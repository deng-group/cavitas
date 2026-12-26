/**
 * A large group's atoms as columns. An atom is its site and its kind, one of the few combinations of lattice image and
 * marks the group's atoms have, so a million atoms are a byte or two each where they were an object each. Sites that
 * count up from 0, as a structure's own atoms do, are not listed. What reads them all goes through `walkEntries`; the
 * rest reads the group's list as an array (`column-array.ts`).
 */
import { columnArray } from "./column-array";
import type { Entry } from "./drawn";

interface Columns {
  count: number;
  /** Atom `n` is site `n` below this; the others' sites are `sites`. */
  inOrder: number;
  sites: Uint32Array;
  kindOf: Uint8Array | Uint16Array | Uint32Array;
  kinds: Omit<Entry, "site">[];
}
const columns = new WeakMap<Entry[], Columns>();

const sameKind = (kind: Omit<Entry, "site">, entry: Entry): boolean => kind.offset === entry.offset && kind.image === entry.image &&
  kind.periodic === entry.periodic && kind.completion === entry.completion && kind.central === entry.central;

/** `entries` as columns, or as they are where an atom has a fog of its own (`Entry.around`). */
export function compactEntries(entries: Entry[]): Entry[] {
  const count = entries.length;
  const numbers = new Uint32Array(count);
  const kinds: Omit<Entry, "site">[] = [];
  const byOffset = new Map<Entry["offset"], number[]>();
  let inOrder = 0;
  for (let at = 0; at < count; at += 1) {
    const entry = entries[at];
    if (entry.around !== undefined) return entries;
    if (inOrder === at && entry.site === at) inOrder += 1;
    let known = byOffset.get(entry.offset);
    if (!known) byOffset.set(entry.offset, (known = []));
    let number = known.find((one) => sameKind(kinds[one], entry));
    if (number === undefined) {
      const { site: _, ...kind } = entry;
      number = kinds.push(kind) - 1;
      known.push(number);
    }
    numbers[at] = number;
  }
  const sites = new Uint32Array(count - inOrder);
  for (let at = inOrder; at < count; at += 1) sites[at - inOrder] = entries[at].site;
  const kindOf = kinds.length <= 0x100 ? Uint8Array.from(numbers) : kinds.length <= 0x10000 ? Uint16Array.from(numbers) : numbers;
  const data: Columns = { count, inOrder, sites, kindOf, kinds };
  const made = columnArray<Entry>(count, (at) => ({ site: siteAt(data, at), ...kinds[kindOf[at]] }));
  columns.set(made, data);
  return made;
}

const siteAt = (data: Columns, at: number): number => (at < data.inOrder ? at : data.sites[at - data.inOrder]);

/** Reads atom `at` of `entries`: one object of the reader's own, filled anew at each read, where they are columns. */
export function entryReader(entries: readonly Entry[]): (at: number) => Entry {
  const data = columns.get(entries as Entry[]);
  if (!data) return (at) => entries[at];
  const entry = {} as Entry;
  return (at) => {
    const kind = data.kinds[data.kindOf[at]];
    entry.site = siteAt(data, at);
    entry.offset = kind.offset;
    entry.image = kind.image;
    entry.periodic = kind.periodic;
    entry.completion = kind.completion;
    entry.central = kind.central;
    return entry;
  };
}

/** Every atom in order, each lent for the length of the call (`entryReader`). */
export function walkEntries(entries: readonly Entry[], take: (entry: Entry, at: number) => void): void {
  const read = entryReader(entries);
  for (let at = 0, { length } = entries; at < length; at += 1) take(read(at), at);
}
