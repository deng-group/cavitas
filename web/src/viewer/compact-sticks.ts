import type { Bonds } from "../document/bonds";
import type { Entry, Stick } from "./drawn";

interface Columns {
  count: number;
  /** Each stick's two places in its group; once settled, those of the sticks in `moved` alone. */
  ends: Uint32Array;
  far: Map<number, Entry>;
  /** Where the sticks are bonds of a document: which one each is. Its strain and order, and once settled its ends, are read there. */
  source?: Bonds;
  bonds: Uint32Array;
  strain: Float64Array;
  order: Uint8Array;
  settled?: boolean;
  /** Set by `settleSticks` where few enough: the sticks, in order, whose places are not their bond's two sites. */
  moved?: Uint32Array;
}
const columns = new WeakMap<Stick[], Columns>();

const wider = <Kind extends Uint32Array | Float64Array | Uint8Array>(values: Kind): Kind => {
  const more = new (values.constructor as new (length: number) => Kind)(values.length * 2);
  more.set(values);
  return more;
};

function appended(data: Columns, first: number, second: number, endEntry?: Entry): number {
  if (data.settled) throw new Error("cavitas: a stick added to a list already settled");
  const at = data.count++;
  if (2 * at === data.ends.length) data.ends = wider(data.ends);
  data.ends[2 * at] = first; data.ends[2 * at + 1] = second;
  if (endEntry) data.far.set(at, endEntry);
  return at;
}

/** Append numeric fields directly on the worker path, without allocating a short-lived bond object. */
export function appendStick(sticks: Stick[], first: number, second: number, strain: number, order: number, endEntry?: Entry): number {
  const data = columns.get(sticks);
  if (!data) return sticks.push({ first, second, strain, order, ...(endEntry ? { endEntry } : {}) });
  if (data.source) throw new Error("cavitas: a stick of a document's bonds is appended by its bond");
  const at = appended(data, first, second, endEntry);
  if (at === data.strain.length) { data.strain = wider(data.strain); data.order = wider(data.order); }
  data.strain[at] = strain; data.order[at] = order;
  return data.count;
}

/** Append bond `bond` of `bonds`, which a list made for those bonds (`compactSticks`) keeps by its number. */
export function appendBond(sticks: Stick[], first: number, second: number, bonds: Bonds, bond: number, endEntry?: Entry): number {
  const data = columns.get(sticks);
  if (data?.source !== bonds) return appendStick(sticks, first, second, bonds.strain(bond), bonds.order(bond), endEntry);
  const at = appended(data, first, second, endEntry);
  if (at === data.bonds.length) data.bonds = wider(data.bonds);
  data.bonds[at] = bond;
  return data.count;
}

/** Fill `stick` with stick `at` of `data`; `place` is where `at` stands in `data.moved`, or -1 where its places are its bond's sites. */
function fill(stick: Stick, data: Columns, at: number, place: number): Stick {
  const { source, bonds, ends, moved } = data;
  const bond = bonds[at];
  if (moved && place < 0) {
    stick.first = source!.start(bond);
    stick.second = source!.end(bond);
  } else {
    const from = 2 * (moved ? place : at);
    stick.first = ends[from];
    stick.second = ends[from + 1];
  }
  stick.strain = source ? source.strain(bond) : data.strain[at];
  stick.order = source ? source.order(bond) : data.order[at];
  return stick;
}

/** Where `at` stands in `moved`, ascending, or -1. */
function placeIn(moved: Uint32Array, at: number): number {
  let low = 0, high = moved.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (moved[middle] === at) return middle;
    if (moved[middle] < at) low = middle + 1; else high = middle - 1;
  }
  return -1;
}

/** Append-only opening storage, for `source`'s bonds where given. No object is retained per bond while the worker prepares its GPU rows. */
export function compactSticks(source?: Bonds): Stick[] {
  const data: Columns = { count: 0, ends: new Uint32Array(2048), far: new Map(), source, bonds: new Uint32Array(source ? 1024 : 0),
    strain: new Float64Array(source ? 0 : 1024), order: new Uint8Array(source ? 0 : 1024) };
  const read = (at: number): Stick | undefined => at < data.count
    ? { ...fill({} as Stick, data, at, data.moved ? placeIn(data.moved, at) : -1), ...(data.far.has(at) ? { endEntry: data.far.get(at) } : {}) } : undefined;
  const target: Stick[] = [];
  const push = (stick: Stick) => appendStick(result, stick.first, stick.second, stick.strain, stick.order, stick.endEntry);
  const result = new Proxy(target, {
    has: (_, key) => typeof key === "string" && /^\d+$/.test(key) ? Number(key) < data.count : key in target,
    get: (_, key) => {
      if (key === "length") return data.count;
      if (key === Symbol.iterator) return function* () { for (let at = 0; at < data.count; at++) yield read(at)!; };
      if (key === "push") return push;
      if (typeof key === "string" && /^\d+$/.test(key)) return read(Number(key));
      return Reflect.get(target, key);
    },
  });
  columns.set(result, data);
  return result;
}

/**
 * No stick is added any more: the columns' spare room goes, and of a document's bonds the places that are their own two
 * sites, as they are wherever an atom's place in its group is its site.
 */
export function settleSticks(sticks: Stick[]): void {
  const data = columns.get(sticks);
  if (!data || data.settled) return;
  data.settled = true;
  const { count, source } = data;
  data.bonds = data.bonds.slice(0, source ? count : 0);
  data.strain = data.strain.slice(0, source ? 0 : count);
  data.order = data.order.slice(0, source ? 0 : count);
  const own = (at: number) => source!.start(data.bonds[at]) === data.ends[2 * at] && source!.end(data.bonds[at]) === data.ends[2 * at + 1];
  let moving = 0;
  if (source) for (let at = 0; at < count; at += 1) if (!own(at)) moving += 1;
  if (!source || 3 * moving >= 2 * count) {
    data.ends = data.ends.slice(0, 2 * count);
    return;
  }
  const moved = new Uint32Array(moving), ends = new Uint32Array(2 * moving);
  for (let at = 0, to = 0; at < count; at += 1) {
    if (own(at)) continue;
    moved[to] = at;
    ends[2 * to] = data.ends[2 * at]; ends[2 * to + 1] = data.ends[2 * at + 1];
    to += 1;
  }
  data.moved = moved;
  data.ends = ends;
}

/** Consume borrowed sticks immediately, as Rows.forEach consumes borrowed drawing rows. */
export function walkSticks(sticks: Stick[], take: (stick: Stick, at: number) => void): void {
  const data = columns.get(sticks);
  if (!data) { for (let at = 0; at < sticks.length; at++) take(sticks[at], at); return; }
  const stick: Stick = { first: 0, second: 0, strain: 0, order: 1 };
  let next = 0;
  for (let at = 0; at < data.count; at++) {
    const place = data.moved && data.moved[next] === at ? next++ : -1;
    fill(stick, data, at, place);
    stick.endEntry = data.far.get(at);
    take(stick, at);
  }
}

export function packedSticks(sticks: Stick[]) {
  const data = columns.get(sticks);
  if (!data) return undefined;
  const ends = new Uint32Array(data.count * 2), strain = new Float64Array(data.count), order = new Uint8Array(data.count);
  walkSticks(sticks, (stick, at) => {
    ends[2 * at] = stick.first; ends[2 * at + 1] = stick.second;
    strain[at] = stick.strain; order[at] = stick.order;
  });
  return { ends, strain, order, far: [...data.far] };
}
