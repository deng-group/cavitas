import type { Object3D } from "three";
import type { Mat3, Vec3 } from "../types";
import type { Tag } from "../viewer/fog";
import { framesOf, type Frames } from "../state/playback";
import { companionOf, type PlaybackScene } from "../viewer/playback";
import { positionsFor, type Positions } from "../viewer/gl/positions";
import { shortest } from "./periodic";
import { markerArrival } from "./marker-arrival";
import { TrackedMarkers, LINEAGE_TEXELS, BADGE_TEXEL, type BandSlot, type SlotPlace } from "./tracked-markers";
import type { PreparedMarker } from "./marker-types";

/** What carries markers to the frames they were not searched on: `stands` is a frame's markers as the series has them, `texels` triples a marker (centre; radius first; badge), and the answer the same markers where they are carried to on `frame`. */
export interface MarkerRide {
  readonly count: number;
  carrier(): (frame: number, stands: Float32Array, texels: number) => Float32Array;
}

/** Internal renderer port. Public series and placement services carry only data. */
export interface MarkerDrawing {
  key: string;
  bornAt: number;
  layer: { root: Object3D; swell(amount: number): void; fade(factor: number): void };
  labels: { root: Object3D; tags: Tag[] };
}
interface BatchPort { flush(): void; uniform(name: string, value: unknown): void }
export interface FollowerStyle<T, D extends MarkerDrawing> {
  track: object;
  band: TrackedMarkers<T>;
  lattice: { matrix: Mat3; inverse: Mat3 };
  shown: Set<string>[];
  visible: boolean;
  ride?: MarkerRide | null;
  key(shape: PreparedMarker<T>): string;
  build(shape: PreparedMarker<T>, options: { key: string; bornAt: number; duration: number; site: number; badgeSite: number }): D;
}

interface Standing<T, D extends MarkerDrawing> {
  drawn: D;
  at: Vec3;
  radius: number;
  strength: number;
  label: string;
  shift: Vec3;
  copies: Set<string>;
  fits: PreparedMarker<T> | null;
  anchored: boolean;
  onStep: boolean;
}

interface Companion<T> {
  frames: Frames;
  /** The markers as the series has them, before anything carries them; the same as `frames` where nothing does. */
  rest: Frames;
  ride: MarkerRide | null;
  forget(frame: number): void;
  positions: Positions;
  writer: Required<Pick<PlaybackScene, "bound" | "solved">>;
  site: Map<string, number>;
  shapes: Map<string, PreparedMarker<T>>;
  admission: string;
  track: object;
}

const CARRIED_KEPT = 6;

/** `rest` carried by `ride`, a frame at a time as each is asked for. A series of one frame is that frame carried to every other. */
function carriedBy(rest: Frames, ride: MarkerRide): { frames: Frames; forget(frame: number): void } {
  const carry = ride.carrier();
  const kept = new Map<number, Float32Array>();
  const frames: Frames = {
    ...rest, count: ride.count, present: rest.count === 1 ? null : rest.present,
    frame(index) {
      let carried = kept.get(index);
      if (!carried) {
        carried = carry(index, rest.frame(index), LINEAGE_TEXELS);
        if (kept.size >= CARRIED_KEPT) kept.delete(kept.keys().next().value!);
        kept.set(index, carried);
      }
      return carried;
    },
  };
  return { frames, forget: (frame) => void kept.delete(frame) };
}

function copiesOf(images: readonly (readonly number[])[], by: readonly number[]): Set<string> {
  return new Set([[0, 0, 0], ...images].map((image) => image.map((value, axis) => value + by[axis]).join(",")));
}

export class MarkerFollower<T, D extends MarkerDrawing> {
  private band: TrackedMarkers<T> | null = null;
  private styling: FollowerStyle<T, D> | null = null;
  private standing = new Map<string, Standing<T, D>>();
  private placed: [number, number, number] = [0, 0, 0];
  private readonly spot: SlotPlace = { centre: [0, 0, 0], radius: 0, strength: 1 };
  private companion: Companion<T> | null = null;
  private companionChanged = false;
  private looks = new WeakMap<PreparedMarker<T>, string>();
  private admitted = new Map<number, Set<string>>();
  private bornAt = 0;
  private arrivals = 0;
  constructor(private readonly batch: BatchPort, private readonly discard: (drawing: D) => void) {}
  get entries(): D[] { return [...this.standing.values()].map(entry => entry.drawn); }
  /** How far each marker stands from its own place; `drawn` is each frame on screen and its weight, for markers that are carried. */
  shifts(drawn: ReadonlyMap<number, number> = new Map()): Record<string, Vec3> {
    const shifts: Record<string, Vec3> = {};
    for (const [key, standing] of this.standing) {
      if (!standing.onStep && this.companion) continue;
      const carried = this.carriedShift(key, drawn);
      shifts[standing.label] = standing.shift.map((value, axis) => value + carried[axis]) as Vec3;
    }
    return shifts;
  }
  private carriedShift(key: string, drawn: ReadonlyMap<number, number>): Vec3 {
    const shift: Vec3 = [0, 0, 0];
    const companion = this.companion;
    const site = companion?.site.get(key);
    if (!companion?.ride || site === undefined) return shift;
    for (const [frame, weight] of drawn) {
      const now = companion.frames.frame(frame), rest = companion.rest.frame(frame);
      for (let axis = 0; axis < 3; axis += 1) shift[axis] += weight * (now[3 * site + axis] - rest[3 * site + axis]);
    }
    return shift;
  }
  update(input: FollowerStyle<T, D>, now: number, duration: number, rebuild: boolean): void {
    const fresh = this.band !== input.band;
    if (fresh || rebuild) this.clearStanding();
    const admission = input.shown.map(ids => [...ids].sort().join(",")).join(";");
    if (fresh || admission !== this.companion?.admission || (input.ride ?? null) !== this.companion?.ride) {
      this.clearStanding();
      this.follows(input.track, input.band, input.shown, admission, input.ride ?? null);
    }
    this.band = input.band;
    this.bornAt = fresh ? (this.styling && duration > 0 ? now : 0) : this.bornAt;
    this.arrivals = duration;
    this.styling = input;
    this.looks = new WeakMap();
    this.admitted = new Map();
    this.place(...this.placed);
  }
  place(from: number, to: number, phase: number): boolean {
    this.placed = [from, to, phase];
    const band = this.band;
    const styling = this.styling;
    if (!band || !styling) return false;
    const { visible } = styling;
    const { slots, along } = band.between(from, to, phase);
    const shown = visible ? this.admittedLabels(from, to, styling) : new Set<string>();

    const seen = new Set<string>();
    let changed = false;
    const companion = this.companion;
    const ensure = (key: string, shape: PreparedMarker<T>): Standing<T, D> => {
      seen.add(key);
      let look = this.looks.get(shape);
      if (look === undefined) {
        look = styling.key(shape);
        this.looks.set(shape, look);
      }
      let standing = this.standing.get(key);
      if (standing && (standing.drawn.key !== look || !this.standsFor(standing, shape))) {
        this.discard(standing.drawn);
        standing = undefined;
      }
      if (standing) return standing;
      const drawn = styling.build(shape, { key: look, bornAt: this.bornAt, duration: this.arrivals,
        site: companion?.site.get(key) ?? 0, badgeSite: (companion?.site.get(key) ?? 0) + BADGE_TEXEL });
      const built: Standing<T, D> = { drawn, at: shape.center, radius: shape.radius, strength: 1,
        label: shape.id, shift: [0, 0, 0], copies: copiesOf(shape.images, [0, 0, 0]),
        fits: shape, anchored: false, onStep: false };
      for (const tag of drawn.labels.tags) {
        tag.arrival = (now) => (companion ? 1 : built.strength) * markerArrival(built.drawn.bornAt, now, this.arrivals);
      }
      this.standing.set(key, built);
      changed = true;
      if (companion) this.anchor(built, key);
      return built;
    };
    if (companion) for (const [key, shape] of companion.shapes) ensure(key, shape).onStep = false;
    for (const slot of slots) {
      if (companion ? !companion.shapes.has(slot.key) || !shown.has(slot.shape.id) : !shown.has(slot.shape.id)) continue;
      const standing = ensure(slot.key, companion ? companion.shapes.get(slot.key)! : slot.shape);
      standing.onStep = true;
      this.stand(standing, slot, along);
    }
    for (const [key, standing] of this.standing) {
      if (seen.has(key)) continue;
      this.discard(standing.drawn);
      this.standing.delete(key);
      changed = true;
    }
    this.batch.flush();
    return changed;
  }

  private stand(standing: Standing<T, D>, slot: BandSlot<T>, along: number): void {
    const spot = this.band!.place(slot, along, this.spot);
    const [x, y, z] = spot.centre;
    const { matrix, inverse } = this.styling!.lattice;
    const [dx, dy, dz] = shortest(matrix, inverse, standing.at, spot.centre);
    const companion = this.companion;
    const site = companion?.site.get(slot.key);
    if (companion && site !== undefined) {
      if (!standing.anchored) this.anchor(standing, slot.key);
    } else {
      standing.drawn.layer.root.position.set(dx, dy, dz);
      standing.drawn.labels.root.position.set(dx, dy, dz);
      standing.drawn.layer.swell(spot.radius - standing.radius);
    }
    standing.strength = spot.strength;
    standing.label = slot.shape.id;
    standing.shift = [x - slot.shape.center[0], y - slot.shape.center[1], z - slot.shape.center[2]];
    const arrival = markerArrival(standing.drawn.bornAt, performance.now(), this.arrivals);
    standing.drawn.layer.fade(companion && site !== undefined ? arrival : spot.strength * arrival);
  }

  private standsFor(standing: Standing<T, D>, shape: PreparedMarker<T>): boolean {
    if (standing.fits === shape) return true;
    const fits = this.sameCopies(standing, shape);
    standing.fits = fits ? shape : null;
    return fits;
  }

  private sameCopies(standing: Standing<T, D>, shape: PreparedMarker<T>): boolean {
    const { matrix, inverse } = this.styling!.lattice;
    const travel = shortest(matrix, inverse, standing.at, shape.center);
    const residue = [0, 1, 2].map((axis) => shape.center[axis] - standing.at[axis] - travel[axis]);
    const whole = [0, 1, 2].map((column) =>
      Math.round(residue[0] * inverse[0][column] + residue[1] * inverse[1][column] + residue[2] * inverse[2][column]));
    const wanted = copiesOf(shape.images, whole);
    return wanted.size === standing.copies.size && [...wanted].every((cell) => standing.copies.has(cell));
  }

  private anchor(standing: Standing<T, D>, key: string): void {
    const companion = this.companion!;
    const site = companion.site.get(key)!;
    const { matrix, inverse } = this.styling!.lattice;
    const frame = companion.rest.frame(this.placed[0]);
    const lineage: Vec3 = [frame[site * 3], frame[site * 3 + 1], frame[site * 3 + 2]];
    const travel = shortest(matrix, inverse, standing.at, lineage);
    standing.drawn.layer.root.position.set(travel[0] - lineage[0], travel[1] - lineage[1], travel[2] - lineage[2]);
    standing.drawn.labels.root.position.copy(standing.drawn.layer.root.position);
    standing.drawn.layer.swell(-standing.radius);
    standing.anchored = true;
  }

  private admittedLabels(from: number, to: number, styling: FollowerStyle<T, D>): Set<string> {
    const on = (frame: number): Set<string> => {
      let labels = this.admitted.get(frame);
      if (!labels) {
        labels = new Set([...(styling.shown[frame] ?? [])]);
        this.admitted.set(frame, labels);
      }
      return labels;
    };
    return from === to ? on(from) : new Set([...on(from), ...on(to)]);
  }

  private clearStanding(): void {
    for (const standing of this.standing.values()) this.discard(standing.drawn);
    this.standing.clear();
  }

  private follows(track: object, band: TrackedMarkers<T>, shown: Set<string>[], admission: string, ride: MarkerRide | null): void {
    this.companion?.positions.dispose();
    const timeline = band.timeline((frame, label) => shown[frame]?.has(label) ?? false);
    const sites = LINEAGE_TEXELS * timeline.lineages.length;
    const rest = framesOf({
      count: timeline.count, sites, positions: timeline.positions, present: timeline.present,
      steps: [], rigidMoves: [], rigidUnits: [], movingFramework: true,
    });
    const { frames, forget } = ride ? carriedBy(rest, ride) : { frames: rest, forget: () => {} };
    const positions = positionsFor(Math.max(1, sites));
    this.companion = {
      frames, rest, ride, forget, positions, track,
      writer: companionOf(positions, frames),
      site: new Map(timeline.lineages.map((key, lineage) => [key, LINEAGE_TEXELS * lineage])),
      shapes: timeline.shapes,
      admission,
    };
    this.companionChanged = true;
    this.batch.uniform("useSites", 1);
    this.batch.uniform("siteRadius", 1);
    this.batch.uniform("easedPresence", 1);
    this.batch.uniform("positionsBefore", positions.before);
    this.batch.uniform("positionsFrom", positions.from);
    this.batch.uniform("positionsTo", positions.to);
    this.batch.uniform("positionsAfter", positions.after);
    this.batch.uniform("positionsShape", positions.shape);
  }

  bound(slot: 0 | 1 | 2 | 3, frame: number): void {
    this.companion?.forget(frame);
    this.companion?.writer.bound(slot, frame);
  }

  solved(slot: number, frames: readonly number[], weights: ArrayLike<number>): void {
    this.companion?.writer.solved(slot, frames, weights);
  }

  get followed(): { positions: Positions; frames: Frames; track: object } | null {
    return this.companion;
  }

  takeCompanionChange(): boolean {
    const changed = this.companionChanged;
    this.companionChanged = false;
    return changed;
  }

  tick(now: number): boolean {
    let arriving = false;
    for (const standing of this.standing.values()) {
      const arrival = markerArrival(standing.drawn.bornAt, now, this.arrivals);
      standing.drawn.layer.fade(this.companion ? arrival : standing.strength * arrival);
      arriving ||= arrival < 1;
    }
    this.batch.flush();
    return arriving;
  }
  dispose(): void {
    this.clearStanding();
    this.band = null;
    this.styling = null;
    if (!this.companion) return;
    this.companion.positions.dispose();
    this.companion = null;
    this.companionChanged = true;
    for (const name of ["useSites", "siteRadius", "easedPresence"]) this.batch.uniform(name, 0);
  }
}
