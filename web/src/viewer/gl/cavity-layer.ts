import { Object3D, type Camera } from "three";
import type { Cell, CavityDocument, CavityOverride, SceneDocument, Settings, Vec3 } from "../../types";
import type { SceneUniforms } from "./imposters";
import { buildMarker, clearMarkers, discard, MarkerBatch, syncMarkers, type CavityMap, type DrawnCavity } from "./shapes";
import { admitted, cavityKey, markerArrival, markersBlend } from "../shapes";
import { cavityMoves, shortest, type CavityMove } from "../step";
import { ease } from "../blend";
import { BADGE_TEXEL, CavityBand, LINEAGE_TEXELS, type BandSlot, type SlotPlace } from "../cavity-band";
import { cavityTrack } from "../../state/cavity-track";
import { cellKey } from "../../lib/cells";
import { framesOf, type Frames } from "../../state/playback";
import { companionOf, type PlaybackScene } from "../playback";
import { positionsFor, type Positions } from "./positions";

/** One followed cavity's markers, built once and moved from then on. */
interface Standing {
  drawn: DrawnCavity;
  /** Where the markers were built, which is what the root's offset is measured from. */
  at: Vec3;
  radius: number;
  /** How strong the sphere stands at the step drawn last, apart from its arrival. */
  strength: number;
  /** The cavity it was last drawn as, and how far it then stood from that cavity's own place. */
  label: string;
  shift: Vec3;
  /** Which cells the built markers stand in, the cavity's own among them, as keys. */
  copies: Set<string>;
  /** The last cavity these markers were found to stand for, which a step draws on every frame. */
  fits: CavityDocument | null;
  /** Whether the markers' rows are placed from their lineage's texels yet. */
  anchored: boolean;
  /** Whether the step drawn last has this cavity on it; on the card the others stand at nothing. */
  onStep: boolean;
}

/**
 * A followed track drawn on the card: every lineage's centre, radius and
 * presence at every frame in textures of its own, bound to the frames the
 * atoms are (`companionOf`), so the weights that move the atoms move the
 * markers, on the pane and on a split's page alike, and no row is written
 * as the frames play.
 */
interface Companion {
  frames: Frames;
  positions: Positions;
  writer: Required<Pick<PlaybackScene, "bound" | "solved">>;
  site: Map<string, number>;
  /** Each lineage the filters let through on some frame, as the cavity it is first drawn as. */
  shapes: Map<string, CavityDocument>;
  /** Which labels the filters let through on each frame, which is what its presence on the card says. */
  admission: string;
  /** The track it was made from, which is what a split's page knows it by. */
  track: object;
}

function copiesOf(images: readonly (readonly number[])[], by: readonly number[]): Set<string> {
  return new Set([[0, 0, 0], ...images].map((image) => image.map((value, axis) => value + by[axis]).join(",")));
}

/** What a followed sequence's markers are drawn with, apart from where each one stands. */
interface Styling {
  document: SceneDocument;
  settings: Settings;
  overrides: Record<string, CavityOverride>;
  cells: Cell[];
  shared: Partial<SceneUniforms>;
  cellsKey: string;
  bornAt: number;
  arrivals: number;
  /** Each shape's look and each frame's admitted labels under this styling, worked out once. */
  looks: WeakMap<CavityDocument, string>;
  admitted: Map<number, Set<string>>;
}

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
  private births = new Map<string, number>();
  private moves: CavityMove[] = [];
  private back = 0;
  private began = 0;
  private duration = 0;
  private arrivals = 0;
  private leaving: { drawn: DrawnCavity; began: number; duration: number; alpha: number; factor: number }[] = [];

  private band: CavityBand | null = null;
  private styling: Styling | null = null;
  private standing = new Map<string, Standing>();
  private placed: [number, number, number] = [0, 0, 0];
  private readonly spot: SlotPlace = { centre: [0, 0, 0], radius: 0, strength: 1 };
  private readonly batch = new MarkerBatch();
  private companion: Companion | null = null;
  private companionChanged = false;

  constructor(readonly root: Object3D) {
    root.add(this.batch.root);
  }

  get entries() {
    return [
      ...this.drawn.values(),
      ...this.leaving.map(entry => entry.drawn),
      ...[...this.standing.values()].map(entry => entry.drawn),
    ];
  }

  /** Each drawn cavity by label, and how far it stands from its own place, which is nothing at rest. */
  shifts(): Record<string, Vec3> {
    const shifts: Record<string, Vec3> = {};
    for (const [label, drawn] of this.drawn) shifts[label] = drawn.layer.root.position.toArray() as Vec3;
    for (const standing of this.standing.values()) if (standing.onStep || !this.companion) shifts[standing.label] = standing.shift;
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
        for (const [label, drawn] of this.drawn) {
          if (matched.has(label)) continue;
          const entry = { drawn, began: now, duration,
            alpha: markerArrival(drawn.bornAt, now, this.arrivals), factor: 1 };
          for (const tag of drawn.labels.tags) tag.arrival = () => entry.alpha * entry.factor;
          this.leaving.push(entry);
          this.drawn.delete(label);
        }
      }
      this.drawn = clearMarkers(this.root, this.drawn);
      this.births.clear();
      for (const move of moves) this.births.set(move.label, 0);
      this.moves = moves;
      this.began = now;
      this.duration = duration;
      this.back = duration > 0 ? 1 : 0;
      this.document = document;
      this.key = key;
    }
    if (options.rebuild) this.drawn = clearMarkers(this.root, this.drawn);
    if (changed) this.arrivals = duration;
    // Explicit birth times also make a late answer's first frame exactly the
    // currently displayed frame, regardless of how long the search took.
    if (changed) for (const cavity of document.cavities) {
      const label = cavity.label || `#${cavity.index}`;
      if (!this.births.has(label)) this.births.set(label, duration > 0 ? now : 0);
    }
    this.drawn = syncMarkers(this.root, this.batch, document, settings, overrides, cells,
      this.drawn, shared, this.births, this.arrivals).drawn;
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
    if (this.drawn.size || this.leaving.length) {
      this.drawn = clearMarkers(this.root, this.drawn);
      this.clearLeaving();
      this.key = "";
    }
    const track = cavityTrack(document);
    const fresh = !this.styling || cavityTrack(this.styling.document) !== track;
    if (fresh) {
      this.clearStanding();
      this.band = new CavityBand(document);
    }
    if (rebuild) this.clearStanding();
    // Which labels the filters let through on each frame is what each
    // lineage's presence on the card says, so the card is drawn again when it
    // changes, and only then.
    const band = this.band!;
    const shown = Array.from({ length: document.frames?.count ?? 1 }, (_, frame) =>
      settings.showCavities ? new Set(admitted(band.cavities(frame), settings).map((cavity) => cavity.label)) : new Set<string>());
    const admission = shown.map((labels) => [...labels].sort().join(",")).join(";");
    if (fresh || admission !== this.companion?.admission) {
      this.clearStanding();
      this.follows(track!, band, shown, admission);
    }
    this.styling = {
      document, settings, overrides, cells, shared,
      cellsKey: cells.map(cell => cellKey(cell.index)).join(";"),
      bornAt: fresh ? (this.styling && duration > 0 ? now : 0) : this.styling!.bornAt,
      arrivals: duration,
      looks: new WeakMap(),
      admitted: new Map(),
    };
    this.place(...this.placed);
  }

  /**
   * Draw the followed cavities as they stand `phase` of the way from frame
   * `from` to frame `to`, which is where the atoms are being drawn. Says
   * whether a sphere was built or taken away, which is when the badges the
   * viewport lays out have changed.
   */
  place(from: number, to: number, phase: number): boolean {
    this.placed = [from, to, phase];
    const band = this.band;
    const styling = this.styling;
    if (!band || !styling) return false;
    const { settings, document, overrides, cells, shared, cellsKey } = styling;
    const { slots, along } = band.between(from, to, phase);
    const shown = settings.showCavities ? this.admittedLabels(band, from, to, styling) : new Set<string>();
    const blend = markersBlend(settings);
    const seen = new Set<string>();
    let changed = false;
    const companion = this.companion;
    /** The markers standing for lineage `key` as `shape`, built again only if they no longer draw it. */
    const ensure = (key: string, shape: CavityDocument): Standing => {
      seen.add(key);
      let look = styling.looks.get(shape);
      if (look === undefined) {
        look = cavityKey({ ...shape, index: 0 }, document, settings, overrides[shape.label], blend, cellsKey) + shape.label;
        styling.looks.set(shape, look);
      }
      let standing = this.standing.get(key);
      if (standing && (standing.drawn.key !== look || !this.standsFor(standing, shape))) {
        discard(this.root, standing.drawn);
        standing = undefined;
      }
      if (standing) return standing;
      const drawn = buildMarker(this.root, this.batch, shape, document, settings, overrides[shape.label], cells,
        shared, { key: look, blend, bornAt: styling.bornAt, duration: styling.arrivals, site: companion?.site.get(key) ?? 0,
          badgeSite: (companion?.site.get(key) ?? 0) + BADGE_TEXEL });
      const built: Standing = { drawn, at: shape.cartesian, radius: shape.radius, strength: 1,
        label: shape.label, shift: [0, 0, 0], copies: copiesOf(shape.boundaryImages, [0, 0, 0]),
        fits: shape, anchored: false, onStep: false };
      // On the card a cavity's own coming and going is its presence there.
      for (const tag of drawn.labels.tags) {
        tag.arrival = () => (companion ? 1 : built.strength) * markerArrival(built.drawn.bornAt, performance.now(), styling.arrivals);
      }
      this.standing.set(key, built);
      changed = true;
      if (companion) this.anchor(built, key);
      return built;
    };
    // On the card every lineage the filters let through anywhere stands from
    // the first frame, and its presence there says where it is drawn: no step
    // builds a marker, and a split or a merge is on the card when it comes.
    if (companion) for (const [key, shape] of companion.shapes) ensure(key, shape).onStep = false;
    for (const slot of slots) {
      if (companion ? !companion.shapes.has(slot.key) || !shown.has(slot.shape.label) : !shown.has(slot.shape.label)) continue;
      // On the card a lineage is built once from its own shape, whose copies across faces are lineages of their own;
      // a step's shape, with that frame's copies, would rebuild it whenever they change.
      const standing = ensure(slot.key, companion ? companion.shapes.get(slot.key)! : slot.shape);
      standing.onStep = true;
      this.stand(standing, slot, along);
    }
    for (const [key, standing] of this.standing) {
      if (seen.has(key)) continue;
      discard(this.root, standing.drawn);
      this.standing.delete(key);
      changed = true;
    }
    this.batch.flush();
    return changed;
  }

  private stand(standing: Standing, slot: BandSlot, along: number): void {
    const spot = this.band!.place(slot, along, this.spot);
    const [x, y, z] = spot.centre;
    // Moved the short way from where the markers were built: they may stand
    // for a cavity written a whole cell away, with its copies to match.
    const { matrix, inverse } = this.styling!.document.lattice;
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
    standing.label = slot.shape.label;
    standing.shift = [x - slot.shape.cartesian[0], y - slot.shape.cartesian[1], z - slot.shape.cartesian[2]];
    const arrival = markerArrival(standing.drawn.bornAt, performance.now(), this.styling!.arrivals);
    // On the card a cavity's own coming and going is its presence there.
    standing.drawn.layer.fade(companion && site !== undefined ? arrival : spot.strength * arrival);
  }

  /**
   * Whether markers already built can stand for `shape`: whether, moved to it
   * the short way, they put a copy in every cell its own copies stand in and
   * in no other. A cavity on a face is written on one side of it in one frame
   * and on the other in the next, with its copies mirrored, and that is the
   * same picture a whole cell along; only a copy gained or lost is a rebuild.
   */
  private standsFor(standing: Standing, shape: CavityDocument): boolean {
    if (standing.fits === shape) return true;
    const fits = this.sameCopies(standing, shape);
    standing.fits = fits ? shape : null;
    return fits;
  }

  private sameCopies(standing: Standing, shape: CavityDocument): boolean {
    const { matrix, inverse } = this.styling!.document.lattice;
    const travel = shortest(matrix, inverse, standing.at, shape.cartesian);
    const residue = [0, 1, 2].map((axis) => shape.cartesian[axis] - standing.at[axis] - travel[axis]);
    const whole = [0, 1, 2].map((column) =>
      Math.round(residue[0] * inverse[0][column] + residue[1] * inverse[1][column] + residue[2] * inverse[2][column]));
    const wanted = copiesOf(shape.boundaryImages, whole);
    return wanted.size === standing.copies.size && [...wanted].every((cell) => standing.copies.has(cell));
  }

  /**
   * Place markers built for a lineage on the card: set once, as how far they
   * stand from their lineage the short way, and grown by nothing but the
   * lineage's own radius, which its texels carry with its centre.
   */
  private anchor(standing: Standing, key: string): void {
    const companion = this.companion!;
    const site = companion.site.get(key)!;
    const { matrix, inverse } = this.styling!.document.lattice;
    const frame = companion.frames.frame(this.placed[0]);
    const lineage: Vec3 = [frame[site * 3], frame[site * 3 + 1], frame[site * 3 + 2]];
    const travel = shortest(matrix, inverse, standing.at, lineage);
    standing.drawn.layer.root.position.set(travel[0] - lineage[0], travel[1] - lineage[1], travel[2] - lineage[2]);
    standing.drawn.labels.root.position.copy(standing.drawn.layer.root.position);
    standing.drawn.layer.swell(-standing.radius);
    standing.anchored = true;
  }

  /** The labels the size filter and the count keep, on either frame of the step. */
  private admittedLabels(band: CavityBand, from: number, to: number, styling: Styling): Set<string> {
    const on = (frame: number): Set<string> => {
      let labels = styling.admitted.get(frame);
      if (!labels) {
        labels = new Set(admitted(band.cavities(frame), styling.settings).map((cavity) => cavity.label));
        styling.admitted.set(frame, labels);
      }
      return labels;
    };
    return from === to ? on(from) : new Set([...on(from), ...on(to)]);
  }

  private clearStanding(): void {
    for (const standing of this.standing.values()) discard(this.root, standing.drawn);
    this.standing.clear();
  }

  private unfollow(): void {
    this.clearStanding();
    this.band = null;
    this.styling = null;
    if (!this.companion) return;
    this.companion.positions.dispose();
    this.companion = null;
    this.companionChanged = true;
    for (const name of ["useSites", "siteRadius", "easedPresence"]) this.batch.uniform(name, 0);
  }

  /** Put a followed track's lineages on the card, and draw the markers from there. */
  private follows(track: object, band: CavityBand, shown: Set<string>[], admission: string): void {
    this.companion?.positions.dispose();
    const timeline = band.timeline((frame, label) => shown[frame]?.has(label) ?? false);
    const sites = LINEAGE_TEXELS * timeline.lineages.length;
    const frames = framesOf({
      count: timeline.count, sites, positions: timeline.positions, present: timeline.present,
      steps: [], rigidMoves: [], rigidUnits: [], movingFramework: true,
    });
    const positions = positionsFor(Math.max(1, sites));
    this.companion = {
      frames, positions, track,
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

  /** The frame the atoms have just bound to `slot`, bound here too. */
  bound(slot: 0 | 1 | 2 | 3, frame: number): void {
    this.companion?.writer.bound(slot, frame);
  }

  /** The blend the atoms have just solved on the CPU, written here too. */
  solved(slot: number, frames: readonly number[], weights: ArrayLike<number>): void {
    this.companion?.writer.solved(slot, frames, weights);
  }

  /** The followed track's textures and frames, for a split's page to play them too; null unless followed. */
  get followed(): { positions: Positions; frames: Frames; track: object } | null {
    return this.companion;
  }

  /** Whether the track on the card has changed since last asked, so every frame must be bound to it again. */
  takeCompanionChange(): boolean {
    const changed = this.companionChanged;
    this.companionChanged = false;
    return changed;
  }

  /** Advance markers only; the atom animation never gets restarted by this. */
  tick(now: number): boolean {
    if (this.band) {
      // A followed sequence moves only when the frames place it; all that
      // runs on the clock is a search's answer arriving.
      let arriving = false;
      for (const standing of this.standing.values()) {
        const arrival = markerArrival(standing.drawn.bornAt, now, this.styling!.arrivals);
        standing.drawn.layer.fade(this.companion ? arrival : standing.strength * arrival);
        arriving ||= arrival < 1;
      }
      this.batch.flush();
      return arriving;
    }
    this.back = this.duration > 0 ? 1 - ease(Math.min(1, (now - this.began) / this.duration)) : 0;
    for (const move of this.moves) {
      const drawn = this.drawn.get(move.label);
      if (!drawn) continue;
      drawn.layer.root.position.set(...move.shift.map(value => value * this.back) as Vec3);
      drawn.labels.root.position.copy(drawn.layer.root.position);
      drawn.layer.swell(Math.cbrt(move.radius ** 3 + this.back * (move.was ** 3 - move.radius ** 3)) - move.radius);
    }
    let more = this.back > 0 && this.moves.length > 0;
    for (const drawn of this.drawn.values()) {
      const factor = markerArrival(drawn.bornAt, now, this.arrivals);
      drawn.layer.fade(factor);
      more ||= factor < 1;
    }
    this.leaving = this.leaving.filter(entry => {
      entry.factor = Math.max(0, 1 - (now - entry.began) / entry.duration);
      entry.drawn.layer.fade(entry.alpha * entry.factor);
      if (entry.factor > 0) return true;
      clearMarkers(this.root, new Map([["departed", entry.drawn]]));
      return false;
    });
    this.batch.flush();
    return more || this.leaving.length > 0;
  }

  private snapshot(): SceneDocument | null {
    if (!this.document) return null;
    const moves = new Map(this.moves.map(move => [move.label, move]));
    return { ...this.document, cavities: this.document.cavities.map(cavity => {
      const move = moves.get(cavity.label);
      return !move ? cavity : { ...cavity,
        cartesian: cavity.cartesian.map((value, axis) => value + move.shift[axis] * this.back) as Vec3,
        radius: Math.cbrt(move.radius ** 3 + this.back * (move.was ** 3 - move.radius ** 3)),
      };
    }) };
  }

  private clearLeaving(): void {
    for (const entry of this.leaving) clearMarkers(this.root, new Map([["departed", entry.drawn]]));
    this.leaving = [];
  }

  dispose(): void {
    this.drawn = clearMarkers(this.root, this.drawn);
    this.clearLeaving();
    this.clearStanding();
    this.batch.dispose();
  }
}
