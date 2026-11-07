import type { Entry, Stick } from "./drawn";

interface Columns {
  count: number;
  ends: Uint32Array;
  strain: Float64Array;
  order: Uint8Array;
  far: Map<number, Entry>;
}
const columns = new WeakMap<Stick[], Columns>();

/** Append numeric fields directly on the worker path, without allocating a short-lived bond object. */
export function appendStick(sticks: Stick[], first: number, second: number, strain: number, order: number, endEntry?: Entry): number {
  const data = columns.get(sticks);
  if (!data) return sticks.push({ first, second, strain, order, ...(endEntry ? { endEntry } : {}) });
  const at = data.count++;
  if (at === data.strain.length) {
    const ends = new Uint32Array(at * 4); ends.set(data.ends); data.ends = ends;
    const strain = new Float64Array(at * 2); strain.set(data.strain); data.strain = strain;
    const order = new Uint8Array(at * 2); order.set(data.order); data.order = order;
  }
  data.ends[2 * at] = first; data.ends[2 * at + 1] = second;
  data.strain[at] = strain; data.order[at] = order;
  if (endEntry) data.far.set(at, endEntry);
  return data.count;
}

/** Append-only opening storage. No object is retained per bond while the worker prepares its GPU rows. */
export function compactSticks(): Stick[] {
  const data: Columns = { count: 0, ends: new Uint32Array(2048), strain: new Float64Array(1024),
    order: new Uint8Array(1024), far: new Map() };
  const read = (at: number): Stick | undefined => at < data.count
    ? { first: data.ends[2 * at], second: data.ends[2 * at + 1], strain: data.strain[at], order: data.order[at],
      ...(data.far.has(at) ? { endEntry: data.far.get(at) } : {}) } : undefined;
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

/** Consume borrowed sticks immediately, as Rows.forEach consumes borrowed drawing rows. */
export function walkSticks(sticks: Stick[], take: (stick: Stick, at: number) => void): void {
  const data = columns.get(sticks);
  if (!data) { for (let at = 0; at < sticks.length; at++) take(sticks[at], at); return; }
  const stick: Stick = { first: 0, second: 0, strain: 0, order: 1 };
  for (let at = 0; at < data.count; at++) {
    stick.first = data.ends[2 * at]; stick.second = data.ends[2 * at + 1];
    stick.strain = data.strain[at]; stick.order = data.order[at]; stick.endEntry = data.far.get(at);
    take(stick, at);
  }
}

export function packedSticks(sticks: Stick[]) {
  const data = columns.get(sticks);
  return data && { ends: data.ends.slice(0, data.count * 2), strain: data.strain.slice(0, data.count),
    order: data.order.slice(0, data.count), far: [...data.far] };
}
