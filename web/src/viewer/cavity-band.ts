import { cavitiesOnFrame, cavityTrack, pendingTrack } from "../state/cavity-track";
import type { CavityDocument, SceneDocument, Vec3 } from "../types";
import { BADGE_SMOOTHING, robustSmooth } from "./cavity-smooth";
import { pathWeights } from "./glide";
import { shortest } from "./step";

/**
 * A followed sequence's cavities between two frames, as the atoms are drawn there.
 *
 * The track Python builds already says which cavity is which from one frame to
 * the next: a label carried, a void split into `A1a` and `A1b`, two merged into
 * the larger one's name, one opened as `N1`, one closed by being absent. Each
 * of those is a pair of a cavity on one frame and a cavity on the other, and a
 * pair is drawn as one sphere travelling between them along the same curve the
 * atoms take, on the same phase: a split is its parent dividing into its
 * children, a merge the reverse, an opening a sphere fading in at its own size and
 * a closing one fading out. Nothing here is a guess from distances; a
 * sequence whose cavities were not followed has one set of cavities on every
 * frame, which stand still.
 *
 * A slot is keyed so that the sphere a step ends with is the sphere the next
 * one starts with: a carried cavity is its label on every step, and so is the
 * part of a split or a merge that keeps its parent's place.
 */

export interface BandSlot {
  key: string;
  /** The cavity the sphere is drawn as: its label, colour and boundary copies. */
  shape: CavityDocument;
  /** Four centres along the curve, unwrapped around the shape's own. */
  centres: [Vec3, Vec3, Vec3, Vec3];
  radii: [number, number, number, number];
  /** Where its badge stands on the step's two frames, on a path smoothed more heavily than the sphere's. */
  badges: [Vec3, Vec3];
  /** How the sphere's strength goes over the step. */
  strength: "whole" | "arrives" | "leaves";
}

export interface SlotPlace {
  centre: Vec3;
  radius: number;
  strength: number;
}

/** Where a cavity stands on a frame once its path through the frames is smoothed (`cavity-smooth.ts`). */
interface Smoothed {
  centre: Vec3;
  radius: number;
  badge: Vec3;
}

/** Texels a lineage takes on the card: its centre, its radius, its badge. */
export const LINEAGE_TEXELS = 3;
/** Which of a lineage's texels its badge reads. */
export const BADGE_TEXEL = 2;

interface Pair {
  from: CavityDocument | null;
  to: CavityDocument | null;
}

/** Everything worked out about one scene's track, cached by frame and step. */
export class CavityBand {
  private readonly frames = new Map<number, Map<string, CavityDocument>>();
  private readonly pairs = new Map<number, Pair[]>();
  private readonly steps = new Map<number, BandSlot[]>();
  private readonly weights = new Float64Array(4);
  private smoothedFrames: Map<number, Map<string, Smoothed>> | null = null;

  constructor(private readonly document: SceneDocument) {}

  get followed(): boolean {
    return cavityTrack(this.document) !== null;
  }

  /** The cavities drawn on one frame. */
  cavities(frame: number): CavityDocument[] {
    return [...this.frame(frame).values()];
  }

  /** The slots standing at rest on one frame. */
  still(frame: number): BandSlot[] {
    return [...this.frame(frame).values()].map((cavity) => {
      const { centre, radius, badge } = this.smoothed(frame, cavity);
      return {
        key: cavity.label,
        shape: cavity,
        centres: [centre, centre, centre, centre],
        radii: [radius, radius, radius, radius],
        badges: [badge, badge],
        strength: "whole",
      };
    });
  }

  /** The slots of the step between frame `first` and the one after it. */
  step(first: number): BandSlot[] {
    const cached = this.steps.get(first);
    if (cached) return cached;
    const slots = this.pairsOf(first).map((pair) => this.slot(first, pair));
    this.steps.set(first, slots);
    return slots;
  }

  /** The slots for a draw between `from` and `to` at `phase`, and the phase along them. */
  between(from: number, to: number, phase: number): { slots: BandSlot[]; along: number } {
    if (from === to || !this.followed) return { slots: this.still(from), along: 0 };
    if (Math.abs(to - from) !== 1) return { slots: this.still(phase < 0.5 ? from : to), along: 0 };
    const first = Math.min(from, to);
    return { slots: this.step(first), along: to > from ? phase : 1 - phase };
  }

  /** Where one slot's sphere stands at `along` through its step. */
  place(slot: BandSlot, along: number, into: SlotPlace): SlotPlace {
    const [w0, w1, w2, w3] = pathWeights(along, this.weights);
    const [c0, c1, c2, c3] = slot.centres;
    for (let axis = 0; axis < 3; axis += 1) {
      into.centre[axis] = w0 * c0[axis] + w1 * c1[axis] + w2 * c2[axis] + w3 * c3[axis];
    }
    const [r0, r1, r2, r3] = slot.radii;
    into.radius = Math.max(0, w0 * r0 + w1 * r1 + w2 * r2 + w3 * r3);
    const eased = along * along * (3 - 2 * along);
    into.strength = slot.strength === "arrives" ? eased : slot.strength === "leaves" ? 1 - eased : 1;
    return into;
  }

  /**
   * Every lineage of the track, frame by frame, as the card draws them.
   *
   * A lineage is what `step` keys a slot by, and a slot says where its cavity
   * stands and how large it is at both frames of its step, and whether it is
   * there at each (an arriving cavity is not at the first, a leaving one not
   * at the second): so each lineage has, at every frame, a centre, a radius
   * and a presence, and the in-between the card draws with the atoms' own four
   * weights is the one `place` works out on the CPU. Each lineage's centres
   * are unwrapped along it, so it travels the short way from frame to frame
   * rather than jumping a cell; a frame it is not on holds the nearest centre
   * it does have, at nothing.
   *
   * Three texels a lineage: `(centre, presence)`, `(radius, 0, 0, presence)`, then `(badge, presence)`, where its
   * badge stands on the more heavily smoothed path (`LINEAGE_TEXELS`).
   * `shown` says which labels the filters let through on a frame: a lineage
   * is present only where it is there and shown, and `shapes` holds each one
   * shown anywhere as the cavity it is first drawn as.
   */
  timeline(shown: (frame: number, label: string) => boolean = () => true): {
    lineages: string[];
    count: number;
    positions: Float32Array;
    present: Uint8Array;
    shapes: Map<string, CavityDocument>;
  } {
    const count = this.document.frames?.count ?? cavityTrack(this.document)?.frames.length ?? 1;
    const lattice = this.document.lattice;
    type Stand = { centre: Vec3; radius: number; badge: Vec3; here: boolean; shape: CavityDocument };
    const byKey = new Map<string, (Stand | undefined)[]>();
    const at = (key: string): (Stand | undefined)[] => {
      let row = byKey.get(key);
      if (!row) byKey.set(key, (row = new Array<Stand | undefined>(count)));
      return row;
    };
    const offer = (key: string, frame: number, stand: Stand): void => {
      const row = at(key);
      // Where two steps say where a lineage stands on the frame between them,
      // the one that has it there wins over the one it arrives into or leaves.
      if (!row[frame] || (!row[frame]!.here && stand.here)) row[frame] = stand;
    };
    if (count < 2 || !this.followed) {
      for (const slot of this.still(0)) {
        for (let frame = 0; frame < count; frame += 1) offer(slot.key, frame, { centre: slot.centres[1], radius: slot.radii[1], badge: slot.badges[0], here: true, shape: slot.shape });
      }
    } else {
      for (let first = 0; first < count - 1; first += 1) {
        for (const slot of this.step(first)) {
          offer(slot.key, first, { centre: slot.centres[1], radius: slot.radii[1], badge: slot.badges[0], here: slot.strength !== "arrives", shape: slot.shape });
          offer(slot.key, first + 1, { centre: slot.centres[2], radius: slot.radii[2], badge: slot.badges[1], here: slot.strength !== "leaves", shape: slot.shape });
        }
      }
    }
    for (const row of byKey.values()) {
      row.forEach((stand, frame) => {
        if (stand?.here && !shown(frame, stand.shape.label)) row[frame] = { ...stand, here: false };
      });
    }
    const { matrix, inverse } = lattice;
    // Each lineage's centres unwrapped along it, so it travels the short way from frame to frame.
    for (const row of byKey.values()) {
      let last: Vec3 | null = null;
      for (let frame = 0; frame < count; frame += 1) {
        const stand = row[frame];
        if (!stand) continue;
        const travel = last ? shortest(matrix, inverse, last, stand.centre) : null;
        const centre: Vec3 = last && travel ? [last[0] + travel[0], last[1] + travel[1], last[2] + travel[2]] : stand.centre;
        const toBadge = shortest(matrix, inverse, centre, stand.badge);
        row[frame] = { ...stand, centre, badge: [centre[0] + toBadge[0], centre[1] + toBadge[1], centre[2] + toBadge[2]] };
        last = centre;
      }
    }
    // Every whole-cell image of a lineage that reaches into the cell on some frame is drawn as an instance of its own,
    // present on the frames where its sphere reaches into the cell: a cavity drifting across a face fades out on one
    // side and in on the other over a step, rather than having its markers rebuilt with another set of copies.
    const reach = [0, 1, 2].map((column) => Math.hypot(inverse[0][column], inverse[1][column], inverse[2][column]));
    const fractional = (point: Vec3) => [0, 1, 2].map((column) =>
      point[0] * inverse[0][column] + point[1] * inverse[1][column] + point[2] * inverse[2][column]);
    const images = (stand: Stand): string[] => {
      const at = fractional(stand.centre);
      const ranges = [0, 1, 2].map((axis) => {
        const extent = stand.radius * reach[axis];
        const low = Math.ceil(-at[axis] - extent + 1e-9);
        const high = Math.floor(1 - at[axis] + extent - 1e-9);
        return Array.from({ length: Math.max(0, high - low + 1) }, (_, step) => low + step);
      });
      const found: string[] = [];
      for (const a of ranges[0]) for (const b of ranges[1]) for (const c of ranges[2]) found.push(`${a},${b},${c}`);
      return found;
    };
    type Instance = { key: string; row: (Stand | undefined)[]; shift: Vec3; image: string };
    const instances: Instance[] = [];
    const shapes = new Map<string, CavityDocument>();
    for (const [key, row] of byKey) {
      const first = row.find((stand) => stand?.here);
      if (!first) continue;
      const wanted = new Set<string>();
      for (const stand of row) if (stand?.here) for (const image of images(stand)) wanted.add(image);
      if (!wanted.size) wanted.add("0,0,0");
      for (const image of [...wanted].sort((x, y) => (x === "0,0,0" ? -1 : y === "0,0,0" ? 1 : x < y ? -1 : 1))) {
        const whole = image.split(",").map(Number);
        const shift: Vec3 = [0, 1, 2].map((axis) =>
          whole[0] * matrix[0][axis] + whole[1] * matrix[1][axis] + whole[2] * matrix[2][axis]) as Vec3;
        const instanceKey = image === "0,0,0" ? key : `${key}@${image}`;
        instances.push({ key: instanceKey, row, shift, image });
        shapes.set(instanceKey, {
          ...first.shape,
          cartesian: [first.centre[0] + shift[0], first.centre[1] + shift[1], first.centre[2] + shift[2]],
          boundaryImages: [],
        });
      }
    }
    const lineages = instances.map((instance) => instance.key);
    const sites = LINEAGE_TEXELS * lineages.length;
    const positions = new Float32Array(count * sites * 3);
    const present = new Uint8Array(count * sites);
    instances.forEach(({ row, shift, image }, lineage) => {
      const nearest = (frame: number): Stand | undefined => {
        for (let reach_ = 1; reach_ < count; reach_ += 1) {
          const found = row[frame - reach_] ?? row[frame + reach_];
          if (found) return found;
        }
        return undefined;
      };
      for (let frame = 0; frame < count; frame += 1) {
        const stand = row[frame] ?? { ...nearest(frame)!, here: false };
        const site = frame * sites + LINEAGE_TEXELS * lineage;
        positions.set([stand.centre[0] + shift[0], stand.centre[1] + shift[1], stand.centre[2] + shift[2]], 3 * site);
        positions[3 * site + 3] = stand.radius;
        positions.set([stand.badge[0] + shift[0], stand.badge[1] + shift[1], stand.badge[2] + shift[2]], 3 * site + 6);
        const here = stand.here && images(stand).includes(image);
        present.fill(here ? 1 : 0, site, site + LINEAGE_TEXELS);
      }
    });
    return { lineages, count, positions, present, shapes };
  }

  /**
   * Where `cavity`, drawn on `frame`, stands once every cavity's path is smoothed: each name's unbroken run of frames
   * is fitted once (`robustSmooth`), its centres unwrapped along it so a run across a cell face is one path.
   */
  private smoothed(frame: number, cavity: CavityDocument): Smoothed {
    const raw = { centre: cavity.cartesian, radius: cavity.radius, badge: cavity.cartesian };
    if (!this.followed) return raw;
    if (!this.smoothedFrames) this.smoothedFrames = this.smoothAll();
    return this.smoothedFrames.get(frame)?.get(cavity.label) ?? raw;
  }

  private smoothAll(): Map<number, Map<string, Smoothed>> {
    const count = this.document.frames?.count ?? cavityTrack(this.document)?.frames.length ?? 1;
    const { matrix, inverse } = this.document.lattice;
    const runs = new Map<string, { frames: number[]; centres: Vec3[]; radii: number[] }[]>();
    for (let frame = 0; frame < count; frame += 1) {
      for (const [label, cavity] of this.frame(frame)) {
        const own = runs.get(label) ?? [];
        runs.set(label, own);
        const run = own[own.length - 1];
        if (run && run.frames[run.frames.length - 1] === frame - 1) {
          const last = run.centres[run.centres.length - 1];
          const travel = shortest(matrix, inverse, last, cavity.cartesian);
          run.frames.push(frame);
          run.centres.push([last[0] + travel[0], last[1] + travel[1], last[2] + travel[2]]);
          run.radii.push(cavity.radius);
        } else {
          own.push({ frames: [frame], centres: [cavity.cartesian], radii: [cavity.radius] });
        }
      }
    }
    const smoothed = new Map<number, Map<string, Smoothed>>();
    for (const [label, own] of runs) {
      for (const run of own) {
        const axes: Float64Array[] = [];
        const badgeAxes: Float64Array[] = [];
        // The sphere's path is smoothed with the track (`smoothedTrack` in state/cavity-track.ts), which every reader
        // shares; only the badge's heavier smoothing is this drawing's own.
        for (let axis = 0; axis < 3; axis += 1) {
          const values = run.centres.map((centre) => centre[axis]);
          axes.push(Float64Array.from(values));
          badgeAxes.push(robustSmooth(values, BADGE_SMOOTHING));
        }
        const radii = Float64Array.from(run.radii);
        run.frames.forEach((frame, at) => {
          let onFrame = smoothed.get(frame);
          if (!onFrame) smoothed.set(frame, (onFrame = new Map()));
          onFrame.set(label, {
            centre: [axes[0][at], axes[1][at], axes[2][at]],
            radius: Math.max(0, radii[at]),
            badge: [badgeAxes[0][at], badgeAxes[1][at], badgeAxes[2][at]],
          });
        });
      }
    }
    return smoothed;
  }

  private frame(index: number): Map<string, CavityDocument> {
    let found = this.frames.get(index);
    if (!found) {
      found = new Map(cavitiesOnFrame(this.document, index).map((cavity) => [cavity.label, cavity]));
      this.frames.set(index, found);
    }
    return found;
  }

  /**
   * The pairs across the step from `first` to the frame after it.
   *
   * The track names each cavity's source on the frame nearer its reference, so
   * after the reference a frame names the one before it, and before the
   * reference the one after it. Either way a pair is a cavity and its source.
   */
  private pairsOf(first: number): Pair[] {
    const cached = this.pairs.get(first);
    if (cached) return cached;
    const track = cavityTrack(this.document);
    const pairs: Pair[] = [];
    const before = this.frame(first);
    const after = this.frame(first + 1);
    if (track && track.frames[first] && track.frames[first + 1]) {
      const childrenLater = first >= track.reference;
      const children = childrenLater ? track.frames[first + 1] : track.frames[first];
      const parents = childrenLater ? before : after;
      const own = childrenLater ? after : before;
      const named = new Set<string>();
      for (const child of children) {
        const drawn = own.get(child.label);
        if (!drawn) continue;
        const sources = child.source.filter((label) => parents.has(label));
        if (!sources.length) {
          pairs.push(childrenLater ? { from: null, to: drawn } : { from: drawn, to: null });
          continue;
        }
        for (const label of sources) {
          named.add(label);
          const parent = parents.get(label)!;
          pairs.push(childrenLater ? { from: parent, to: drawn } : { from: drawn, to: parent });
        }
      }
      for (const [label, parent] of parents) {
        if (named.has(label)) continue;
        pairs.push(childrenLater ? { from: parent, to: null } : { from: null, to: parent });
      }
    } else if (pendingTrack(this.document) && first + 1 < (this.document.frames?.count ?? 0)) {
      // A frame not searched yet holds a searched one's cavities (`searchedFrame`): each is itself on both sides.
      for (const [label, from] of before) pairs.push({ from, to: after.get(label) ?? null });
      for (const [label, to] of after) if (!before.has(label)) pairs.push({ from: null, to });
    }
    this.pairs.set(first, pairs);
    return pairs;
  }

  private slot(first: number, pair: Pair): BandSlot {
    const pairs = this.pairsOf(first);
    const { from, to } = pair;
    const lattice = this.document.lattice;
    const unwrap = (near: Vec3, far: Vec3): Vec3 => {
      const travel = shortest(lattice.matrix, lattice.inverse, near, far);
      return [near[0] + travel[0], near[1] + travel[1], near[2] + travel[2]];
    };
    if (!from || !to) {
      const only = (from ?? to)!;
      const { centre, radius, badge } = this.smoothed(from ? first : first + 1, only);
      return {
        key: only.label,
        shape: only,
        centres: [centre, centre, centre, centre],
        radii: [radius, radius, radius, radius],
        badges: [badge, badge],
        strength: from ? "leaves" : "arrives",
      };
    }
    // Of the pairs sharing a parent (a split) or a child (a merge), one keeps
    // the place of the cavity they share and is drawn whole; the others are
    // the part that divides away from it, or the part that runs into it.
    const siblings = pairs.filter((other) => other.from === from && other.to);
    const partners = pairs.filter((other) => other.to === to && other.from);
    const splitting = siblings.length > 1;
    const merging = partners.length > 1;
    const keeps = (candidates: Pair[], label: string, pick: (other: Pair) => CavityDocument) =>
      candidates.reduce((best, other) =>
        heir(pick(other).label, label) > heir(pick(best).label, label) ||
        (heir(pick(other).label, label) === heir(pick(best).label, label) && pick(other).radius > pick(best).radius)
          ? other
          : best,
      );
    const primarySplit = !splitting || keeps(siblings, from.label, (other) => other.to!) === pair;
    const primaryMerge = !merging || keeps(partners, to.label, (other) => other.from!) === pair;
    const shape = merging && !primaryMerge ? from : to;
    const key = from.label === to.label ? to.label
      : splitting && primarySplit ? from.label
      : merging && primaryMerge ? to.label
      : `${from.label}>${to.label}`;
    const before = this.neighbour(first - 1, from, "before");
    const after = this.neighbour(first + 1, to, "after");
    const atFrom = this.smoothed(first, from);
    const atTo = this.smoothed(first + 1, to);
    const atPrevious = before ? this.smoothed(first - 1, before) : atFrom;
    const atNext = after ? this.smoothed(first + 2, after) : atTo;
    const c1 = unwrap(this.smoothed(shape === from ? first : first + 1, shape).centre, atFrom.centre);
    const c0 = unwrap(c1, atPrevious.centre);
    const c2 = unwrap(c1, atTo.centre);
    const c3 = unwrap(c2, atNext.centre);
    return {
      key,
      shape,
      centres: [c0, c1, c2, c3],
      radii: [atPrevious.radius, atFrom.radius, atTo.radius, atNext.radius],
      badges: [unwrap(c1, atFrom.badge), unwrap(c2, atTo.badge)],
      strength: !primarySplit ? "arrives" : !primaryMerge ? "leaves" : "whole",
    };
  }

  /** The cavity on the far side of `cavity` one step further along its own line, if one is. */
  private neighbour(first: number, cavity: CavityDocument, side: "before" | "after"): CavityDocument | null {
    if (first < 0 || !this.frame(first + 1).size || !this.frame(first).size) return null;
    const pairs = this.pairsOf(first);
    const along = pairs.filter((pair) => (side === "before" ? pair.to === cavity : pair.from === cavity));
    const ends = along.map((pair) => (side === "before" ? pair.from : pair.to)).filter(Boolean) as CavityDocument[];
    return ends.find((other) => other.label === cavity.label) ?? ends[0] ?? null;
  }
}

/** How much of `label` continues `parent`'s name: the parent itself, then its first child. */
function heir(label: string, parent: string): number {
  if (label === parent) return 2;
  if (label === `${parent}a`) return 1;
  return 0;
}
