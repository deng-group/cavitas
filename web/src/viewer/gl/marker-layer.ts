import { MarkerFollower, type MarkerRide } from "../../engine/marker-follower";
import type { PreparedMarker } from "../../engine/marker-types";
import { markMoves } from "../../engine/mark-moves";
import type { Mark, Marks } from "../../engine/scene-layers";
import { motionDamping } from "../../lib/cell-damping";
import { Object3D, type Camera } from "three";
import type { CellIndex, SceneDocument, Vec3 } from "../../types";
import type { SceneUniforms } from "./imposters";
import { buildMarker, cellsKeyOf, clearMarkers, discard, MarkerBatch, nameOf, syncMarkers, type DrawnMarker, type MarkerMap } from "./markers";
import { MarkerTransitions } from "../../engine/marker-transitions";
import { MarkBand } from "../mark-band";
import { markKey, type MarkGround } from "../marks";

export interface MarkerUpdate {
  now: number;
  duration: number;
  waiting: boolean;
  /** Whether what stood before may be carried across to what stands now. */
  continuous: boolean;
  rebuild?: boolean;
  ride?: MarkerRide | null;
}

/** The scene the marks last stood in, for the step to the next. */
interface Stood { document: MarkerGround["document"]; marks: readonly Mark[] }
export type MarkerGround = MarkGround & { document: Pick<SceneDocument, "lattice" | "selectionRun"> };

/**
 * One scene layer's marks, persistent and independent of the framework's geometry and clock.
 *
 * A run whose marks were followed is drawn another way, from its `MarkBand`: each mark is built once and then placed on
 * every draw at the frames and phase the atoms are drawn at (`place`), so it travels the atoms' curve on their clock, and
 * a frame costs an offset and a uniform a mark rather than a rebuild of every one.
 */
export class MarkerLayer {
  drawn: MarkerMap = new Map();
  private stood: Stood | null = null;
  private key = "";
  private band: MarkBand | null = null;
  private readonly batch = new MarkerBatch();
  private readonly follower = new MarkerFollower<Mark, DrawnMarker>(this.batch, drawn => discard(this.root, drawn));
  private readonly transitions = new MarkerTransitions<DrawnMarker>(drawn => discard(this.root, drawn), () => this.batch.flush());
  private track: object | null = null;
  private damping = -1;
  /** The marks of a run nobody followed, one frame's, and what says they are still the same ones. */
  private only: { key: string } | null = null;

  constructor(readonly root: Object3D) {
    root.add(this.batch.root);
  }

  get entries() {
    return [
      ...this.drawn.values(),
      ...this.transitions.leaving.map(entry => entry.drawn),
      ...this.follower.entries,
    ];
  }

  /** Each drawn mark by name, and how far it stands from its own place, which is nothing at rest. */
  shifts(frames?: ReadonlyMap<number, number>): Record<string, Vec3> {
    const shifts: Record<string, Vec3> = {};
    for (const [name, drawn] of this.drawn) shifts[name] = drawn.layer.root.position.toArray() as Vec3;
    for (const [id, shift] of Object.entries(this.follower.shifts(frames))) shifts[this.band?.nameOf(id) ?? id] = shift;
    return shifts;
  }

  get tags() {
    return this.entries.flatMap(entry => entry.labels.tags);
  }

  /** Bring every badge's rows up to date for the camera about to draw it. */
  layout(camera: Camera, height: number): void {
    this.batch.badges.layout(camera, height);
  }

  /** What a scene-wide uniform is handed to: every mark is drawn by the one batch. */
  get layers() {
    return [this.batch];
  }

  update(marks: Marks, ground: MarkerGround, shared: Partial<SceneUniforms>, options: MarkerUpdate): void {
    const { now, duration, continuous } = options;
    const ride = options.ride ?? null;
    if (marks.series || (ride && marks.still.length)) {
      this.follow(marks, ground, shared, now, duration, options.rebuild ?? false, ride);
      this.batch.flush();
      return;
    }
    if (this.band) this.unfollow();
    this.tick(now);
    // An unanswered question is not a measured disappearance. Keep the last
    // answer until the new one arrives; an answered empty list is different.
    const held = options.waiting && continuous && this.stood ? this.stood : null;
    const document = held?.document ?? ground.document, still = held?.marks ?? marks.still;
    const { matrix, inverse } = document.lattice, run = document.selectionRun;
    const key = JSON.stringify([matrix, still.map(({ name, center, radius, images, badgeAt, pieces, source }) => [name, center, radius, images, badgeAt, pieces, source])]);
    const changed = key !== this.key;
    if (changed) {
      const previous = this.standing();
      const oneRun = previous?.document.selectionRun !== undefined && previous.document.selectionRun === run;
      const sameCell = previous && (oneRun || JSON.stringify(previous.document.lattice.matrix) === JSON.stringify(matrix));
      const moves = sameCell && continuous ? markMoves(previous.marks, still, { matrix, inverse, oneRun }) : [];
      const matched = new Set(moves.map(move => move.before));
      if (continuous && duration > 0) {
        this.transitions.depart(this.drawn, matched, now, duration);
      }
      this.drawn = clearMarkers(this.root, this.drawn);
      this.transitions.births.clear();
      for (const move of moves) this.transitions.births.set(move.name, 0);
      this.transitions.moves = moves.map(({ name, shift, radius, was }) => ({ id: name, shift, radius, was }));
      this.transitions.began = now;
      this.transitions.duration = duration;
      this.transitions.back = duration > 0 ? 1 : 0;
      this.stood = { document, marks: still };
      this.key = key;
    }
    if (options.rebuild) this.drawn = clearMarkers(this.root, this.drawn);
    if (changed) this.transitions.arrivals = duration;
    // Explicit birth times also make a late answer's first frame exactly the
    // currently displayed frame, regardless of how long the answer took.
    if (changed) still.forEach((mark, at) => {
      const name = nameOf(mark, at);
      if (!this.transitions.births.has(name)) this.transitions.births.set(name, duration > 0 ? now : 0);
    });
    this.drawn = syncMarkers(this.root, this.batch, held ? { marks: { ...marks, still }, ground: { ...ground, document }, shared } : { marks, ground, shared },
      this.drawn, this.transitions.births, this.transitions.arrivals);
    for (const name of ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter", "positionsShape"] as const) {
      if (shared[name] !== undefined) this.batch.uniform(name, shared[name]);
    }
    if (!marks.visible || !continuous) this.clearLeaving();
    this.tick(now);
  }

  /**
   * Take a followed run's marks, or a new way of drawing them, and draw them where the frames last placed them.
   *
   * The spheres standing are kept wherever their look is unchanged, so a slider rebuilds only what it changed. A series
   * the layer has not drawn before is a new answer, and arrives the way one does.
   */
  private follow(marks: Marks, ground: MarkerGround, shared: Partial<SceneUniforms>, now: number, duration: number, rebuild: boolean, ride: MarkerRide | null): void {
    if (this.drawn.size || this.transitions.leaving.length) {
      this.drawn = clearMarkers(this.root, this.drawn);
      this.clearLeaving();
      this.key = "";
    }
    const { lattice } = ground.document, { series } = marks;
    this.only = series ? null : this.oneFrame(lattice, marks.still);
    const track = this.only ?? series!.of;
    const damping = motionDamping(ground.settings);
    if (this.track !== track || this.damping !== damping) {
      this.band = new MarkBand(series ?? { of: track, count: 1, frame: () => marks.still, links: () => [] }, lattice as SceneDocument["lattice"], series !== null);
      this.track = track; this.damping = damping;
    }
    const band = this.band!;
    const shown = Array.from({ length: series?.count ?? 1 }, (_, frame) => {
      if (!marks.visible) return new Set<string>();
      const names = new Set(marks.shown(band.marks(frame)).map(mark => mark.name));
      return new Set(band.engine.elements(frame).filter(item => names.has(item.payload.name)).map(item => item.id));
    });
    const cellsKey = cellsKeyOf(ground);
    const stands = (item: PreparedMarker<Mark>): Mark => ({ ...item.payload, center: item.center, images: item.images.map(image => [...image] as CellIndex), badgeAt: item.labelPosition });
    this.follower.update({
      track, ride, band: band.engine, lattice, shown, visible: marks.visible,
      key: item => markKey(item.payload, marks.paint(item.payload), marks.look, ground.settings, cellsKey),
      build: (item, options) => buildMarker(this.root, this.batch, stands(item), { marks, ground, shared }, options),
    }, now, duration, rebuild);
  }
  /** One object for as long as a run's one searched frame has the same marks, however its scene is drawn again. */
  private oneFrame(lattice: Pick<SceneDocument["lattice"], "matrix">, marks: readonly Mark[]): { key: string } {
    const key = JSON.stringify([lattice.matrix, marks]);
    return this.only?.key === key ? this.only : { key };
  }
  place(from: number, to: number, phase: number): boolean {
    return this.only ? this.follower.place(0, 0, 0) : this.follower.place(from, to, phase);
  }
  bound(slot: 0 | 1 | 2 | 3, frame: number): void { this.follower.bound(slot, frame); }
  solved(slot: number, frames: readonly number[], weights: ArrayLike<number>): void { this.follower.solved(slot, frames, weights); }
  get followed() { return this.follower.followed; }
  takeCompanionChange(): boolean { return this.follower.takeCompanionChange(); }
  private unfollow(): void { this.follower.dispose(); this.band = null; this.track = null; this.only = null; this.damping = -1; }

  /** Lay a pass loop's fade over every mark (`viewer/pass-fade.ts`). */
  dim(value: number): void {
    this.batch.dim(value);
  }

  /** Advance the marks only; the atom animation never gets restarted by this. */
  tick(now: number): boolean {
    if (this.band) {
      return this.follower.tick(now);
    }
    return this.transitions.tick(this.drawn, now);
  }

  /** The marks as they stand at this moment, part way through a step included. */
  private standing(): Stood | null {
    if (!this.stood) return null;
    return { ...this.stood, marks: this.stood.marks.map(mark => {
      const place = this.transitions.snapshot(mark.name, mark.center);
      return place ? { ...mark, center: place.center, radius: place.radius } : mark;
    }) };
  }

  private clearLeaving(): void { this.transitions.clearLeaving(); }

  dispose(): void {
    this.drawn = clearMarkers(this.root, this.drawn);
    this.clearLeaving();
    this.follower.dispose();
    this.batch.dispose();
  }
}
