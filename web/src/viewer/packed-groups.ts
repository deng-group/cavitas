import type { CellIndex, Vec3 } from "../types";
import type { DrawnGroup, Entry, Stick } from "./drawn";
import { packedSticks } from "./compact-sticks";

/** Draw membership crossing a worker boundary as columns, never one cloned object per atom or bond. */
export interface PackedGroup extends Omit<DrawnGroup, "entries" | "sticks"> {
  sites: Uint32Array;
  cells: Uint32Array;
  flags: Uint8Array;
  offsets: Vec3[];
  images: (CellIndex | undefined)[];
  aroundValues?: Float64Array;
  ends: Uint32Array;
  strain: Float64Array;
  order: Uint8Array;
  far: [number, Entry][];
}

export function packGroups(groups: readonly DrawnGroup[]): PackedGroup[] {
  return groups.map(({ entries, sticks, ...group }) => {
    const sites = new Uint32Array(entries.length), cells = new Uint32Array(entries.length), flags = new Uint8Array(entries.length);
    const offsets: Vec3[] = [], images: (CellIndex | undefined)[] = [];
    const known = new Map<Vec3, number>();
    let aroundValues: Float64Array | undefined;
    entries.forEach((entry, at) => {
      let cell = known.get(entry.offset);
      if (cell === undefined) { cell = offsets.length; known.set(entry.offset, cell); offsets.push(entry.offset); images.push(entry.image); }
      sites[at] = entry.site; cells[at] = cell;
      flags[at] = (entry.periodic ? 1 : 0) | (entry.completion ? 2 : 0) | (entry.central ? 4 : 0);
      if (entry.around !== undefined) { aroundValues ??= new Float64Array(entries.length).fill(NaN); aroundValues[at] = entry.around; }
    });
    const compact = packedSticks(sticks);
    if (compact) return { ...group, sites, cells, flags, offsets, images, aroundValues, ...compact };
    const ends = new Uint32Array(sticks.length * 2), strain = new Float64Array(sticks.length), order = new Uint8Array(sticks.length);
    const far: [number, Entry][] = [];
    sticks.forEach((stick, at) => {
      ends[2 * at] = stick.first; ends[2 * at + 1] = stick.second; strain[at] = stick.strain; order[at] = stick.order;
      if (stick.endEntry) far.push([at, stick.endEntry]);
    });
    return { ...group, sites, cells, flags, offsets, images, aroundValues, ends, strain, order, far };
  });
}

/** Array-compatible column views for the infrequent readers of membership (picking, fitting and exports).
 * The draw loop reads the prepared GPU rows and brick columns directly. */
function columnArray<T>(length: number, read: (index: number) => T): T[] {
  const target: T[] = [];
  return new Proxy(target, {
    has: (_, key) => typeof key === "string" && /^\d+$/.test(key) ? Number(key) < length : key in target,
    get: (_, key) => {
      if (key === "length") return length;
      if (key === Symbol.iterator) return function* () { for (let at = 0; at < length; at++) yield read(at); };
      if (key === "forEach") return (take: (value: T, at: number) => void) => { for (let at = 0; at < length; at++) take(read(at), at); };
      if (typeof key === "string" && /^\d+$/.test(key)) { const at = Number(key); return at < length ? read(at) : undefined; }
      return Reflect.get(target, key);
    },
  });
}

export function unpackGroups(packed: readonly PackedGroup[]): DrawnGroup[] {
  return packed.map(({ sites, cells, flags, offsets, images, aroundValues, ends, strain, order, far, ...group }) => {
    const entries = columnArray<Entry>(sites.length, (at) => {
      const cell = cells[at], bits = flags[at];
      return { site: sites[at], offset: offsets[cell], ...(images[cell] ? { image: images[cell] } : {}),
        ...(bits & 1 ? { periodic: true } : {}), ...(bits & 2 ? { completion: true } : {}), ...(bits & 4 ? { central: true } : {}),
        ...(aroundValues && !Number.isNaN(aroundValues[at]) ? { around: aroundValues[at] } : {}) };
    });
    const outside = new Map(far);
    const sticks = columnArray<Stick>(strain.length, (at) => ({ first: ends[2 * at], second: ends[2 * at + 1],
      strain: strain[at], order: order[at], ...(outside.has(at) ? { endEntry: outside.get(at) } : {}) }));
    return { ...group, entries, sticks };
  });
}
