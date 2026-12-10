import { MarkerFollower } from "../../engine/marker-follower";
import type { PreparedMarker } from "../../engine/marker-types";
import { withCavityLabelAnchor } from "../../state/cavity-label-anchor";
import { motionDamping } from "../../lib/cell-damping";
import { Object3D, type Camera } from "three";
import type { Cell, CavityDocument, CavityOverride, SceneDocument, Settings, Vec3 } from "../../types";
import type { SceneUniforms } from "./imposters";
import { buildMarker, clearMarkers, discard, MarkerBatch, syncMarkers, type CavityMap, type DrawnCavity } from "./shapes";
import { admitted, cavityKey, markersBlend } from "../shapes";
import { cavityMoves } from "../step";
import { MarkerTransitions } from "../../engine/marker-transitions";
import { CavityBand } from "../cavity-band";
import { cavityTrack } from "../../state/cavity-track";
import { cellKey } from "../../lib/cells";

/**
 * A persistent marker layer, independent of the framework's geometry and clock.
 *
 * A sequence whose cavities were followed is drawn another way, from its
 * `CavityBand`: each cavity is built once and then placed on every draw at the
 * frames and phase the atoms are drawn at (`place`), so it travels the atoms'
 * curve on their clock, and a frame costs an offset and a uniform per sphere
 * rather than a rebuild of every marker.
 */
export class CavityLayer {
  drawn: CavityMap = new Map();
  private document: SceneDocument | null = null;
  private key = "";
  private band: CavityBand | null = null;
  private readonly batch = new MarkerBatch();
  private readonly follower = new MarkerFollower<CavityDocument, DrawnCavity>(this.batch, drawn => discard(this.root, drawn));
  private readonly transitions = new MarkerTransitions<DrawnCavity>(drawn => discard(this.root, drawn), () => this.batch.flush());
  private track: object | null = null;
  private damping = -1;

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

  /** Each drawn cavity by label, and how far it stands from its own place, which is nothing at rest. */
  shifts(): Record<string, Vec3> {
    const shifts: Record<string, Vec3> = {};
    for (const [label, drawn] of this.drawn) shifts[label] = drawn.layer.root.position.toArray() as Vec3;
    for (const [id, shift] of Object.entries(this.follower.shifts())) shifts[this.band?.labelOf(id) ?? id] = shift;
    return shifts;
  }

  get tags() {
    return this.entries.flatMap(entry => entry.labels.tags);
  }

  /** Bring every badge's rows up to date for the camera about to draw it. */
  layout(camera: Camera, height: number): void {
    this.batch.badges.layout(camera, height);
  }

  /** What a scene-wide uniform is handed to: every marker is drawn by the one batch. */
  get layers() {
    return [this.batch];
  }

  update(document: SceneDocument, settings: Settings, overrides: Record<string, CavityOverride>,
    cells: Cell[], shared: Partial<SceneUniforms>,
    options: { now: number; duration: number; waiting: boolean; continuous: boolean; rebuild?: boolean },
  ): void {
    const { now, duration, continuous } = options;
    if (cavityTrack(document)) {
      this.follow(document, settings, overrides, cells, shared, now, duration, options.rebuild ?? false);
      this.batch.flush();
      return;
    }
    if (this.band) this.unfollow();
    this.tick(now);
    // An unanswered search is not a measured disappearance. Keep the last
    // answer until the new one arrives; an answered empty list is different.
    if (options.waiting && continuous && this.document) document = this.document;
    const key = JSON.stringify([document.lattice.matrix, document.cavities]);
    const changed = key !== this.key;
    if (changed) {
      const previous = this.snapshot();
      const sameCell = previous && (JSON.stringify(previous.lattice.matrix) === JSON.stringify(document.lattice.matrix) ||
        (previous.selectionRun !== undefined && previous.selectionRun === document.selectionRun));
      const moves = previous && sameCell && continuous
        ? cavityMoves(previous, document, document.lattice.matrix, document.lattice.inverse) : [];
      const matched = new Set(moves.map(move => move.previousLabel));
      if (continuous && duration > 0) {
        this.transitions.depart(this.drawn, matched, now, duration);
      }
      this.drawn = clearMarkers(this.root, this.drawn);
      this.transitions.births.clear();
      for (const move of moves) this.transitions.births.set(move.label, 0);
      this.transitions.moves = moves.map(({ label, shift, radius, was }) => ({ id: label, shift, radius, was }));
      this.transitions.began = now;
      this.transitions.duration = duration;
      this.transitions.back = duration > 0 ? 1 : 0;
      this.document = document;
      this.key = key;
    }
    if (options.rebuild) this.drawn = clearMarkers(this.root, this.drawn);
    if (changed) this.transitions.arrivals = duration;
    // Explicit birth times also make a late answer's first frame exactly the
    // currently displayed frame, regardless of how long the search took.
    if (changed) for (const cavity of document.cavities) {
      const label = cavity.label || `#${cavity.index}`;
      if (!this.transitions.births.has(label)) this.transitions.births.set(label, duration > 0 ? now : 0);
    }
    this.drawn = syncMarkers(this.root, this.batch, document, settings, overrides, cells,
      this.drawn, shared, this.transitions.births, this.transitions.arrivals).drawn;
    for (const name of ["positionsBefore", "positionsFrom", "positionsTo", "positionsAfter", "positionsShape"] as const) {
      if (shared[name] !== undefined) this.batch.uniform(name, shared[name]);
    }
    if (!settings.showCavities || !continuous) this.clearLeaving();
    this.tick(now);
  }

  /**
   * Take a followed sequence's scene, or a new way of drawing it, and draw it
   * where the frames last placed it.
   *
   * The spheres standing are kept wherever their look is unchanged, so a
   * slider rebuilds only what it changed. A track the layer has not drawn
   * before is a search's answer, and arrives the way one does.
   */
  private follow(document: SceneDocument, settings: Settings, overrides: Record<string, CavityOverride>,
    cells: Cell[], shared: Partial<SceneUniforms>, now: number, duration: number, rebuild: boolean): void {
    if (this.drawn.size || this.transitions.leaving.length) {
      this.drawn = clearMarkers(this.root, this.drawn);
      this.clearLeaving();
      this.key = "";
    }
    const track = cavityTrack(document)!;
    const damping = motionDamping(settings);
    if (this.track !== track || this.damping !== damping) {
      this.band = new CavityBand(document, damping);
      this.track = track; this.damping = damping;
    }
    const band = this.band!;
    const shown = Array.from({ length: document.frames?.count ?? 1 }, (_, frame) => {
      if (!settings.showCavities) return new Set<string>();
      const labels = new Set(admitted(band.cavities(frame), settings).map(cavity => cavity.label));
      return new Set(band.engine.elements(frame).filter(item => labels.has(item.payload.label)).map(item => item.id));
    });
    const blend = markersBlend(settings), cellsKey = cells.map(cell => cellKey(cell.index)).join(";");
    const shape = (item: PreparedMarker<CavityDocument>) => withCavityLabelAnchor({
      ...item.payload, cartesian: item.center, boundaryImages: item.images.map(image => [...image] as Cell["index"]),
    }, item.labelPosition);
    this.follower.update({
      track, band: band.engine, lattice: document.lattice, shown, visible: settings.showCavities,
      key: item => cavityKey({ ...shape(item), index: 0 }, document, settings, overrides[item.payload.label], blend, cellsKey) + item.payload.label,
      build: (item, options) => buildMarker(this.root, this.batch, shape(item), document, settings, overrides[item.payload.label], cells, shared,
        { ...options, blend }),
    }, now, duration, rebuild);
  }
  place(from: number, to: number, phase: number): boolean { return this.follower.place(from, to, phase); }
  bound(slot: 0 | 1 | 2 | 3, frame: number): void { this.follower.bound(slot, frame); }
  solved(slot: number, frames: readonly number[], weights: ArrayLike<number>): void { this.follower.solved(slot, frames, weights); }
  get followed() { return this.follower.followed; }
  takeCompanionChange(): boolean { return this.follower.takeCompanionChange(); }
  private unfollow(): void { this.follower.dispose(); this.band = null; this.track = null; this.damping = -1; }

  /** Advance markers only; the atom animation never gets restarted by this. */
  /** Lay a pass loop's fade over every sphere marker (`viewer/pass-fade.ts`). */
  dim(value: number): void {
    this.batch.dim(value);
  }

  tick(now: number): boolean {
    if (this.band) {
      return this.follower.tick(now);
    }
    return this.transitions.tick(this.drawn, now);
  }

  private snapshot(): SceneDocument | null {
    if (!this.document) return null;
    return { ...this.document, cavities: this.document.cavities.map(cavity => {
      const place = this.transitions.snapshot(cavity.label, cavity.cartesian);
      return place ? { ...cavity, cartesian: place.center, radius: place.radius } : cavity;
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
