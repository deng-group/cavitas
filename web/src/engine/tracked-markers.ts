import type { Vec3, Mat3 } from "../types";
import { pathWeights } from "../viewer/glide";
import { shortest } from "./periodic";
import type { PreparedMarker } from "./marker-types";

/** A prepared data source, invalidated only when the series or its style changes. */
export interface MarkerSource<T> {
  count: number;
  followed: boolean;
  lattice: { matrix: Mat3; inverse: Mat3 };
  /** null is pending; [] is an answered empty frame. Replace the source when an answer arrives. */
  frame(index: number): PreparedMarker<T>[] | null;
  /** Chronological links; null endpoints describe isolated arrivals/departures. */
  links?(first: number): readonly (readonly [string | null, string | null])[];
}

export interface BandSlot<T = unknown> {
  key: string;
  shape: PreparedMarker<T>;
  centres: [Vec3, Vec3, Vec3, Vec3];
  radii: [number, number, number, number];
  badges: [Vec3, Vec3];
  strength: "whole" | "arrives" | "leaves";
}

export interface SlotPlace {
  centre: Vec3;
  radius: number;
  strength: number;
}

interface Smoothed {
  centre: Vec3;
  radius: number;
  badge: Vec3;
}

export const LINEAGE_TEXELS = 3;
export const BADGE_TEXEL = 2;

interface Pair<T> {
  from: PreparedMarker<T> | null;
  to: PreparedMarker<T> | null;
}

export class TrackedMarkers<T> {
  private readonly frames = new Map<number, Map<string, PreparedMarker<T>>>();
  private readonly pairs = new Map<number, Pair<T>[]>();
  private readonly steps = new Map<number, BandSlot<T>[]>();
  private readonly weights = new Float64Array(4);

  constructor(private readonly source: MarkerSource<T>) {}

  get followed(): boolean {
    return this.source.followed;
  }

  elements(frame: number): PreparedMarker<T>[] {
    return [...this.frame(frame).values()];
  }

  still(frame: number): BandSlot<T>[] {
    return [...this.frame(frame).values()].map((element) => {
      const { centre, radius, badge } = this.smoothed(element);
      return {
        key: element.id,
        shape: element,
        centres: [centre, centre, centre, centre],
        radii: [radius, radius, radius, radius],
        badges: [badge, badge],
        strength: "whole",
      };
    });
  }

  step(first: number): BandSlot<T>[] {
    const cached = this.steps.get(first);
    if (cached) return cached;
    const pairs = this.pairsOf(first);
    const slots: BandSlot<T>[] = [];
    const outgoing = new Map<PreparedMarker<T>, PreparedMarker<T>[]>();
    const incoming = new Map<PreparedMarker<T>, PreparedMarker<T>[]>();
    for (const { from, to } of pairs) if (from && to) {
      outgoing.set(from, [...outgoing.get(from) ?? [], to]);
      incoming.set(to, [...incoming.get(to) ?? [], from]);
    }
    const leaving = new Set<PreparedMarker<T>>(), arriving = new Set<PreparedMarker<T>>();
    for (const pair of pairs) {
      const { from, to } = pair;
      if (!from || !to || (outgoing.get(from)!.length === 1 && incoming.get(to)!.length === 1)) {
        slots.push(this.slot(first, pair));
        continue;
      }
      if (!leaving.has(from)) {
        leaving.add(from);
        slots.push(this.eventSlot(first, from, outgoing.get(from)!, "leaves"));
      }
      if (!arriving.has(to)) {
        arriving.add(to);
        slots.push(this.eventSlot(first, to, incoming.get(to)!, "arrives"));
      }
    }
    this.steps.set(first, slots);
    return slots;
  }

  between(from: number, to: number, phase: number): { slots: BandSlot<T>[]; along: number } {
    if (from === to || !this.followed) return { slots: this.still(from), along: 0 };
    if (Math.abs(to - from) !== 1) return { slots: this.still(phase < 0.5 ? from : to), along: 0 };
    const first = Math.min(from, to);
    return { slots: this.step(first), along: to > from ? phase : 1 - phase };
  }

  place(slot: Pick<BandSlot<T>, "centres" | "radii" | "strength">, along: number, into: SlotPlace): SlotPlace {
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

  timeline(shown: (frame: number, label: string) => boolean = () => true): {
    lineages: string[];
    count: number;
    positions: Float32Array;
    present: Uint8Array;
    shapes: Map<string, PreparedMarker<T>>;
  } {
    const count = this.source.count;
    const lattice = this.source.lattice;
    type Stand = { centre: Vec3; radius: number; badge: Vec3; here: boolean; shape: PreparedMarker<T> };
    const byKey = new Map<string, (Stand | undefined)[]>();
    const at = (key: string): (Stand | undefined)[] => {
      let row = byKey.get(key);
      if (!row) byKey.set(key, (row = new Array<Stand | undefined>(count)));
      return row;
    };
    const offer = (key: string, frame: number, stand: Stand): void => {
      const row = at(key);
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
        if (stand?.here && !shown(frame, stand.shape.id)) row[frame] = { ...stand, here: false };
      });
    }
    const { matrix, inverse } = lattice;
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
    const shapes = new Map<string, PreparedMarker<T>>();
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
          center: [first.centre[0] + shift[0], first.centre[1] + shift[1], first.centre[2] + shift[2]],
          images: [],
          labelPosition: first.badge.map((value, axis) => value + shift[axis]) as Vec3,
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

  private smoothed(element: PreparedMarker<T>): Smoothed {
    return { centre: element.center, radius: element.radius, badge: element.labelPosition };
  }

  private frame(index: number): Map<string, PreparedMarker<T>> {
    let found = this.frames.get(index);
    if (!found) {
      let items = this.source.frame(index);
      if (items === null) {
        for (let at = index - 1; at >= 0 && items === null; at--) items = this.source.frame(at);
        for (let at = index + 1; at < this.source.count && items === null; at++) items = this.source.frame(at);
      }
      found = new Map();
      for (const element of items ?? []) {
        if (!element.id || found.has(element.id)) throw new Error("tracked-markers.id must be nonempty and unique within a frame");
        found.set(element.id, element);
      }
      this.frames.set(index, found);
    }
    return found;
  }

  private pairsOf(first: number): Pair<T>[] {
    const cached = this.pairs.get(first);
    if (cached) return cached;
    const pairs: Pair<T>[] = [];
    const before = this.frame(first);
    const after = this.frame(first + 1);
    const pending = this.source.frame(first) === null || this.source.frame(first + 1) === null;
    const links = this.source.links?.(first) ?? [...after.values()].flatMap(item =>
      (pending && before.has(item.id) ? [item.id] : item.parents).map(parent => [parent, item.id] as const));
    const usedBefore = new Set<string>(), usedAfter = new Set<string>();
    for (const [parent, child] of links) {
      const from = parent === null ? null : before.get(parent), to = child === null ? null : after.get(child);
      if (from === undefined || to === undefined) continue;
      pairs.push({ from, to });
      if (parent !== null) usedBefore.add(parent);
      if (child !== null) usedAfter.add(child);
    }
    for (const [id, to] of after) if (!usedAfter.has(id)) pairs.push({ from: null, to });
    for (const [id, from] of before) if (!usedBefore.has(id)) pairs.push({ from, to: null });
    this.pairs.set(first, pairs);
    return pairs;
  }

  private slot(first: number, pair: Pair<T>): BandSlot<T> {
    const { from, to } = pair;
    const lattice = this.source.lattice;
    const unwrap = (near: Vec3, far: Vec3): Vec3 => {
      const travel = shortest(lattice.matrix, lattice.inverse, near, far);
      return [near[0] + travel[0], near[1] + travel[1], near[2] + travel[2]];
    };
    if (!from || !to) {
      const only = (from ?? to)!;
      const { centre, radius, badge } = this.smoothed(only);
      return {
        key: only.id,
        shape: only,
        centres: [centre, centre, centre, centre],
        radii: [radius, radius, radius, radius],
        badges: [badge, badge],
        strength: from ? "leaves" : "arrives",
      };
    }
    const shape = to;
    const key = to.id;
    const before = this.neighbour(first - 1, from, "before");
    const after = this.neighbour(first + 1, to, "after");
    const atFrom = this.smoothed(from);
    const atTo = this.smoothed(to);
    const atPrevious = before ? this.smoothed(before) : atFrom;
    const atNext = after ? this.smoothed(after) : atTo;
    const c1 = unwrap(this.smoothed(shape).centre, atFrom.centre);
    const c0 = unwrap(c1, atPrevious.centre);
    const c2 = unwrap(c1, atTo.centre);
    const c3 = unwrap(c2, atNext.centre);
    return {
      key,
      shape,
      centres: [c0, c1, c2, c3],
      radii: [atPrevious.radius, atFrom.radius, atTo.radius, atNext.radius],
      badges: [unwrap(c1, atFrom.badge), unwrap(c2, atTo.badge)],
      strength: "whole",
    };
  }

  /** Every endpoint owns its own fading marker; no branch inherits another endpoint's opacity. */
  private eventSlot(first: number, own: PreparedMarker<T>, linked: PreparedMarker<T>[],
    strength: "arrives" | "leaves"): BandSlot<T> {
    const { matrix, inverse } = this.source.lattice;
    const unwrap = (near: Vec3, far: Vec3): Vec3 => {
      const travel = shortest(matrix, inverse, near, far);
      return [near[0] + travel[0], near[1] + travel[1], near[2] + travel[2]];
    };
    const average = (items: PreparedMarker<T>[]): Smoothed => {
      const stands = items.map(item => this.smoothed(item));
      const centers = stands.map(stand => unwrap(own.center, stand.centre));
      const badges = stands.map((stand, i) => unwrap(centers[i], stand.badge));
      return {
        centre: [0, 1, 2].map(axis => centers.reduce((sum, point) => sum + point[axis], 0) / centers.length) as Vec3,
        badge: [0, 1, 2].map(axis => badges.reduce((sum, point) => sum + point[axis], 0) / badges.length) as Vec3,
        radius: stands.reduce((sum, stand) => sum + stand.radius, 0) / stands.length,
      };
    };
    const shared = average(linked), at = this.smoothed(own);
    const arrives = strength === "arrives";
    const from = arrives ? shared : at, to = arrives ? at : shared;
    const previous = arrives ? shared : this.smoothed(this.neighbour(first - 1, own, "before") ?? own);
    const next = arrives ? this.smoothed(this.neighbour(first + 1, own, "after") ?? own) : shared;
    const c1 = unwrap(own.center, from.centre), c2 = unwrap(c1, to.centre);
    return {
      key: own.id, shape: own, strength,
      centres: [unwrap(c1, previous.centre), c1, c2, unwrap(c2, next.centre)],
      radii: [previous.radius, from.radius, to.radius, next.radius],
      badges: [unwrap(c1, from.badge), unwrap(c2, to.badge)],
    };
  }

  private neighbour(first: number, element: PreparedMarker<T>, side: "before" | "after"): PreparedMarker<T> | null {
    if (first < 0 || !this.frame(first + 1).size || !this.frame(first).size) return null;
    const pairs = this.pairsOf(first);
    const along = pairs.filter((pair) => (side === "before" ? pair.to === element : pair.from === element));
    const ends = along.map((pair) => (side === "before" ? pair.from : pair.to)).filter(Boolean) as PreparedMarker<T>[];
    return ends.find((other) => other.id === element.id) ?? ends[0] ?? null;
  }
}
