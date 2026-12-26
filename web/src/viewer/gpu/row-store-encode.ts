/**
 * The shared row store's encoding (`spec/rendering/md60.md`, "Shared row store"): an opaque group's atom or bond rows
 * as the WebGPU engine keeps them, spatially sorted and compact. A row keeps only what is its own (its sites, a style
 * index and a placement index); every value rows share (radius, colours, alpha, veil, sectors, trims; lattice offsets
 * and a lane's guide) is kept once in a table, so a per-row exception is simply one more table entry. The engine
 * decodes a row into the very texels `gl/instances.ts` writes (`gpu/row-store-wgsl.ts`), bit for bit, so every
 * shader reads the rows as ever.
 *
 * Layout, in u32 words, four to a texel: two header texels (rows at, styles at, places at, kind, as texel indices; then
 * the largest radius and the largest lane offset of any style, as floats, for a culling block's cheap bound), then the
 * style table, the placement table and the rows. An atom row is two words: its site's float bits, and its style
 * (16 bits) and placement (16 bits). A bond row is four: both sites' float bits, its style and its placement.
 *
 * Rows are sorted by their site's cell (`gpu/row-store-cells.ts`: 8 A cells, the stream's tile size, along a Z-order
 * curve), so a culling block of 256 rows holds atoms near one another. Nothing here touches the card.
 */
import { ATOM_TEXELS, BOND_TEXELS } from "../gl/instances";
import { cellOfSite, orderByCells, type SiteCells } from "./row-store-cells";

/** Texels a header, an atom style, an atom placement, a bond style and a bond placement take. */
export const HEADER_TEXELS = 2;
export const ATOM_STYLE_TEXELS = 2;
export const ATOM_PLACE_TEXELS = 1;
export const BOND_STYLE_TEXELS = 4;
export const BOND_PLACE_TEXELS = 3;
/** The most styles or placements an atom row can name in its 16 bits. */
export const ATOM_INDEX_LIMIT = 0x10000;

/** Site words, floats' bits: the first `inOrder` of them are the sites 0, 1, 2 on, as a structure's own atoms are, and `rest` the others. */
export interface SiteWords { inOrder: number; rest: Uint32Array }

const float = new Float32Array(1), bits = new Uint32Array(float.buffer);
/** `words` with the run they start by told by its length. */
function siteWords(words: Uint32Array): SiteWords {
  let inOrder = 0;
  for (; inOrder < words.length; inOrder += 1) {
    float[0] = inOrder;
    if (words[inOrder] !== bits[0]) break;
  }
  return { inOrder, rest: words.subarray(inOrder) };
}

/** Each original row's place in `order`, a store's order of them. */
export function inverseOf(order: Uint32Array): Uint32Array {
  const inverse = new Uint32Array(order.length);
  for (let at = 0; at < order.length; at += 1) inverse[order[at]] = at;
  return inverse;
}

/** Rows encoded for the card, and what a later encoding of the same rows may reuse. */
export interface EncodedRows {
  /** The buffer's words: header, styles, placements, rows. */
  words: Uint32Array;
  kind: "atoms" | "bonds";
  count: number;
  styles: number;
  places: number;
  /** Store row to original row. */
  order: Uint32Array;
  /** Each original row's site words (an atom one, a bond two), to tell whether a later encoding may keep `order`. */
  sites: SiteWords;
  /** The cells the rows were sorted by. */
  cells: SiteCells | null;
  /** The largest radius over the styles, as the header holds it (kept here: the words may be let go once sent). */
  radius?: number;
}

/**
 * Fixed-width tuples of u32, each kept once, by open addressing.
 * Usage: `const set = new TupleSet(8, rows); const index = set.add(scratch);` with `scratch` filled first.
 */
export class TupleSet {
  /** The tuples kept, `width` words each, in the order first added. */
  values: Uint32Array;
  count = 0;
  private slots: Int32Array;

  /**
   * @param width words a tuple holds
   * @param expected a guess of how many tuples are added, for the first sizes
   */
  constructor(readonly width: number, expected: number) {
    this.values = new Uint32Array(Math.max(16, Math.min(expected, 1 << 16)) * width);
    this.slots = new Int32Array(1 << Math.max(4, Math.ceil(Math.log2(Math.max(16, Math.min(expected, 1 << 16)) * 2)))).fill(-1);
  }

  /** The index of the tuple in `tuple` (its first `width` words), added if new. */
  add(tuple: Uint32Array): number {
    const mask = this.slots.length - 1;
    let slot = hashOf(tuple, this.width) & mask;
    for (;;) {
      const held = this.slots[slot];
      if (held < 0) break;
      if (this.equals(held, tuple)) return held;
      slot = (slot + 1) & mask;
    }
    const index = this.count++;
    if (this.values.length < this.count * this.width) this.values = grown(this.values, this.count * this.width);
    this.values.set(tuple.subarray(0, this.width), index * this.width);
    this.slots[slot] = index;
    if (this.count * 2 > this.slots.length) this.rehash();
    return index;
  }

  /** Whether tuple `index` holds `tuple`. */
  private equals(index: number, tuple: Uint32Array): boolean {
    const at = index * this.width;
    for (let k = 0; k < this.width; k += 1) if (this.values[at + k] !== tuple[k]) return false;
    return true;
  }

  /** Twice the slots, every tuple placed again. */
  private rehash(): void {
    this.slots = new Int32Array(this.slots.length * 2).fill(-1);
    const mask = this.slots.length - 1;
    for (let index = 0; index < this.count; index += 1) {
      let slot = hashOf(this.values.subarray(index * this.width), this.width) & mask;
      while (this.slots[slot] >= 0) slot = (slot + 1) & mask;
      this.slots[slot] = index;
    }
  }
}

/** FNV-1a over a tuple's words, finished with a xor-shift so nearby values spread. */
function hashOf(tuple: Uint32Array, width: number): number {
  let hash = 2166136261;
  for (let k = 0; k < width; k += 1) hash = Math.imul(hash ^ tuple[k], 16777619);
  hash ^= hash >>> 15;
  return Math.imul(hash, 0x2c1b3c6d) >>> 0;
}

/** `values` copied into an array of at least `least` words, doubled. */
function grown(values: Uint32Array, least: number): Uint32Array {
  const next = new Uint32Array(Math.max(least, values.length * 2));
  next.set(values);
  return next;
}

/** Words of a bond's texels its style keeps, in table order (a pad word ends it): radius, alpha, lateral, the trims' fourth word, both looks, the trims. */
const BOND_STYLE_WORDS = [2, 3, 7, 27, 12, 13, 14, 15, 16, 17, 18, 19, 24, 25, 26] as const;
/** Words of a bond's texels its placement keeps (a pad word ends it): the start offset and the guide's fourth word, the end offset and guide site, the guide offset. */
const BOND_PLACE_WORDS = [4, 5, 6, 23, 8, 9, 10, 11, 20, 21, 22] as const;

/** The order a previous encoding of the same rows used, where every row names the same sites by the same cells; else null. */
function reusedOrder(previous: EncodedRows | null | undefined, kind: EncodedRows["kind"], sites: Uint32Array, cells: SiteCells | null): Uint32Array | null {
  if (!previous || previous.kind !== kind || previous.cells !== cells) return null;
  const now = siteWords(sites), { inOrder, rest } = previous.sites;
  if (now.inOrder !== inOrder || now.rest.length !== rest.length) return null;
  for (let at = 0; at < rest.length; at += 1) if (rest[at] !== now.rest[at]) return null;
  return previous.order;
}

/** The rows' order: kept from `previous` where it may be, else by their first site's cell, else as they are. */
function rowOrder(count: number, sites: Uint32Array, perRow: number, cells: SiteCells | null, previous: EncodedRows | null | undefined, kind: EncodedRows["kind"]): Uint32Array {
  const kept = reusedOrder(previous, kind, sites, cells);
  if (kept) return kept;
  if (!cells) return identity(count);
  const floats = new Float32Array(sites.buffer, sites.byteOffset, sites.length);
  return orderByCells(count, (row) => cellOfSite(cells, floats[row * perRow]));
}

/**
 * Atom rows (`ATOM_TEXELS` texels a row, `gl/instances.ts` `atomTexels`) encoded for the store.
 * @param texels the rows' texels
 * @param count rows
 * @param cells the sites' cells (`gpu/row-store-cells.ts`), for the sort and the block table; null keeps the rows' order
 * @param previous the last encoding of these rows, whose order is kept where the rows name the same sites
 * @returns the encoding, or null where the styles or placements outgrow an atom row's 16 bits
 */
export function encodeAtoms(texels: Float32Array, count: number, cells: SiteCells | null, previous?: EncodedRows | null): EncodedRows | null {
  const stride = ATOM_TEXELS * 4;
  const words = new Uint32Array(texels.buffer, texels.byteOffset, count * stride);
  const sites = new Uint32Array(count);
  for (let row = 0; row < count; row += 1) sites[row] = words[row * stride];
  const order = rowOrder(count, sites, 1, cells, previous, "atoms");
  const styles = new TupleSet(ATOM_STYLE_TEXELS * 4, 64);
  const places = new TupleSet(ATOM_PLACE_TEXELS * 4, 64);
  const tuple = new Uint32Array(8);
  const rows = new Uint32Array(Math.ceil(count / 2) * 4);
  for (let at = 0; at < count; at += 1) {
    const base = order[at] * stride;
    for (let k = 0; k < 8; k += 1) tuple[k] = words[base + 4 + k];
    const style = styles.add(tuple);
    tuple.set(words.subarray(base + 1, base + 4));
    tuple[3] = 0;
    const place = places.add(tuple);
    if (style >= ATOM_INDEX_LIMIT || place >= ATOM_INDEX_LIMIT) return null;
    rows[at * 2] = words[base];
    rows[at * 2 + 1] = (style | (place << 16)) >>> 0;
  }
  return assemble({ kind: "atoms", count, styles, places, rows, order, sites, cells });
}

/**
 * Bond rows (`BOND_TEXELS` texels a row, `gl/instances.ts` `bondTexels`) encoded for the store; sorted by the cell of
 * the site each bond starts at. Parameters as `encodeAtoms`; never null, as a bond row's indices are whole words.
 */
export function encodeBonds(texels: Float32Array, count: number, cells: SiteCells | null, previous?: EncodedRows | null): EncodedRows {
  const stride = BOND_TEXELS * 4;
  const words = new Uint32Array(texels.buffer, texels.byteOffset, count * stride);
  const sites = new Uint32Array(count * 2);
  for (let row = 0; row < count; row += 1) { sites[row * 2] = words[row * stride]; sites[row * 2 + 1] = words[row * stride + 1]; }
  const order = rowOrder(count, sites, 2, cells, previous, "bonds");
  const styles = new TupleSet(BOND_STYLE_TEXELS * 4, 64);
  const places = new TupleSet(BOND_PLACE_TEXELS * 4, 64);
  const tuple = new Uint32Array(16);
  const rows = new Uint32Array(count * 4);
  for (let at = 0; at < count; at += 1) {
    const base = order[at] * stride;
    BOND_STYLE_WORDS.forEach((word, k) => { tuple[k] = words[base + word]; });
    tuple[15] = 0;
    const style = styles.add(tuple);
    BOND_PLACE_WORDS.forEach((word, k) => { tuple[k] = words[base + word]; });
    tuple[11] = 0;
    rows.set([words[base], words[base + 1], style, places.add(tuple)], at * 4);
  }
  return assemble({ kind: "bonds", count, styles, places, rows, order, sites, cells });
}

/** 0, 1, ... count - 1. */
function identity(count: number): Uint32Array {
  const order = new Uint32Array(count);
  for (let at = 0; at < count; at += 1) order[at] = at;
  return order;
}

/** The largest radius and the largest lane offset (absolute) over the styles: an atom's radius is its style's first word, a bond's its first, its lane offset its third. */
function reachOf(kind: EncodedRows["kind"], styles: TupleSet): [number, number] {
  const floats = new Float32Array(styles.values.buffer, 0, styles.count * styles.width);
  let radius = 0;
  let lateral = 0;
  for (let at = 0; at < styles.count; at += 1) {
    radius = Math.max(radius, floats[at * styles.width]);
    if (kind === "bonds") lateral = Math.max(lateral, Math.abs(floats[at * styles.width + 2]));
  }
  return [radius, lateral];
}

/** What `assemble` lays out: the tables, the rows and their order. */
interface Parts {
  kind: EncodedRows["kind"]; count: number; styles: TupleSet; places: TupleSet; rows: Uint32Array; order: Uint32Array; sites: Uint32Array;
  cells: SiteCells | null;
}

/** The buffer's words: the header, the style table, the placement table and the rows, each a whole number of texels. */
function assemble({ kind, count, styles, places, rows, order, sites, cells }: Parts): EncodedRows {
  const styleWords = styles.count * styles.width;
  const placeWords = places.count * places.width;
  const stylesAt = HEADER_TEXELS;
  const placesAt = stylesAt + styleWords / 4;
  const rowsAt = placesAt + placeWords / 4;
  const words = new Uint32Array(rowsAt * 4 + rows.length);
  words.set([rowsAt, stylesAt, placesAt, kind === "bonds" ? 1 : 0], 0);
  const reach = reachOf(kind, styles);
  new Float32Array(words.buffer, 16, 2).set(reach);
  words.set(styles.values.subarray(0, styleWords), stylesAt * 4);
  words.set(places.values.subarray(0, placeWords), placesAt * 4);
  words.set(rows, rowsAt * 4);
  return { words, kind, count, styles: styles.count, places: places.count, order, sites: siteWords(sites), cells, radius: reach[0] };
}

/**
 * Texel `t` of store row `row`, as the original rows held it: `gpu/row-store-wgsl.ts` on the page, for checks and for
 * giving rows back. Writes four words into `out` at `at`.
 */
export function decodeTexel(encoded: EncodedRows, row: number, t: number, out: Uint32Array, at = 0): void {
  const w = encoded.words;
  const [rowsAt, stylesAt, placesAt] = [w[0], w[1], w[2]];
  if (encoded.kind === "atoms") {
    const own = rowsAt * 4 + row * 2;
    const style = (stylesAt + (w[own + 1] & 0xffff) * ATOM_STYLE_TEXELS) * 4;
    const place = (placesAt + (w[own + 1] >>> 16)) * 4;
    if (t === 0) out.set([w[own], w[place], w[place + 1], w[place + 2]], at);
    else out.set(w.subarray(style + (t - 1) * 4, style + t * 4), at);
    return;
  }
  const own = (rowsAt + row) * 4;
  const s = (stylesAt + w[own + 2] * BOND_STYLE_TEXELS) * 4;
  const p = (placesAt + w[own + 3] * BOND_PLACE_TEXELS) * 4;
  const texel = [[w[own], w[own + 1], w[s], w[s + 1]], [w[p], w[p + 1], w[p + 2], w[s + 2]], [w[p + 4], w[p + 5], w[p + 6], w[p + 7]],
    [w[s + 4], w[s + 5], w[s + 6], w[s + 7]], [w[s + 8], w[s + 9], w[s + 10], w[s + 11]], [w[p + 8], w[p + 9], w[p + 10], w[p + 3]],
    [w[s + 12], w[s + 13], w[s + 14], w[s + 3]]][t];
  out.set(texel, at);
}
