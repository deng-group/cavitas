import type { Chunk } from "../../state/stream-pieces";

/**
 * A composed frame packed for the card at six bytes a site rather than sixteen: each site's xyz as three 16-bit
 * integers, 65535ths of its tile's span on each axis from the tile's origin, in the order of the run's groups
 * (`groupSites`), not of its sites.
 *
 * In the groups' order because that is the order a chunk keeps: a chunk holds each of its group's sites as a 16-bit
 * place in its tile's box over the chunk's frames, member after member, so a frame whose every group is held is
 * packed by copying each group's run of integers whole (`placePacked`), and the origin and span are the box's. The
 * card puts each site back in its place as it decodes (`gl/slice-upload.ts`, `gpu/unpack.ts`), rather than each site
 * being placed one by one, in site order. Its floats are not written;
 * they are the same integers decoded (`decodeFloats`) as `placeChunk` decodes them, written on the page only for
 * a reader that wants them, and the card decodes them itself to within the rounding of a float32. Any other frame
 * (one the pyramid previews in part) is composed as floats and packed from them (`pack`): per tile, the origin is
 * the least coordinate of its sites at that frame and the span its extent on each axis, so a site is off by at most
 * half a 65535th of its tile's span on each axis. A streamed frame holds every site, so presence is not packed.
 *
 * A packed frame is a buffer of its own, the one the composer is lent and the page recycles: `texels × 3` u16, then
 * `tiles × 8` floats (origin xyz, then span xyz, a float after each), 6 bytes a site and 32 a tile. Its floats are
 * not in it: until 2026-10-23 they were, in front, 16 bytes a site reserved in every buffer the composer and the page
 * held (25.4 of 26.5 MB a buffer at M2). Whoever wants them decodes them (`decodeFloats`) into an array of its own: a
 * position texture's, or a reader's `sites × 3`. Nothing here imports three: the composer's worker packs with it.
 */

/** The steps a 16-bit coordinate has. */
export const STEPS = 65535;
/** Floats a tile's origin and span take: two texels of four. */
export const TILE_FLOATS = 8;
/** u16 a site takes. */
export const PACKED_VALUES = 3;

/** What packing a run's frames needs to know of its sites: each site's tile, the groups' order of the sites, how many tiles. */
export interface Layout {
  tileOf: Int32Array;
  groupSites: Int32Array;
  tiles: number;
}

/** A composed frame as a position texture takes it: its floats, four a texel, or a packed frame's buffer. */
export type FrameData = Float32Array | ArrayBuffer;

/** The bytes of a packed frame's buffer; `texels` is even, a texture's whole rows, so the tiles' floats are aligned. */
export function packedBytes(texels: number, tiles: number): number {
  return texels * PACKED_VALUES * 2 + tiles * TILE_FLOATS * 4;
}

/** A packed frame: its sites' integers and its tiles' origins and spans. */
export interface Packing {
  texels: Uint16Array;
  tiles: Float32Array;
}

/** The packing a frame's buffer holds, or null where the buffer is too small for it. */
export function packingOf(buffer: ArrayBuffer, texels: number, tiles: number): Packing | null {
  if (buffer.byteLength < packedBytes(texels, tiles)) return null;
  return {
    texels: new Uint16Array(buffer, 0, texels * PACKED_VALUES),
    tiles: new Float32Array(buffer, texels * PACKED_VALUES * 2, tiles * TILE_FLOATS),
  };
}

/**
 * Pack frame `within` of `chunk`, the group whose members start at `first` in the groups' order, into `packed`,
 * with its tiles' origins and spans into `meta`, as the chunk holds it: one copy of the group's run.
 */
export function placePacked(chunk: Chunk, within: number, packed: Uint16Array, meta: Float32Array, first: number): void {
  const { sites, memberTile, extent, tiles } = chunk;
  const values = memberTile.length * PACKED_VALUES;
  for (let tile = 0; tile < tiles.length; tile += 1) {
    const at = tiles[tile] * TILE_FLOATS;
    for (let axis = 0; axis < 3; axis += 1) {
      const low = extent[tile * 6 + axis];
      meta[at + axis] = low;
      // As `placeChunk` takes it: a float32 span.
      meta[at + 4 + axis] = Math.fround(extent[tile * 6 + 3 + axis] - low);
    }
  }
  packed.set(sites.subarray(within * values, (within + 1) * values), first * PACKED_VALUES);
}

/**
 * A packed frame's floats, four a texel (xyz and 1), written into `floats`: each site decoded from its integers as
 * `placeChunk` decodes a chunk's, so they are the floats composing would have written.
 */
export function decodeFloats(floats: Float32Array, { texels: packed, tiles: meta }: Packing, layout: Layout): void {
  const { tileOf, groupSites } = layout;
  for (let at = 0; at < groupSites.length; at += 1) {
    const site = groupSites[at];
    const tile = tileOf[site] * TILE_FLOATS;
    const out = site * 4;
    const from = at * PACKED_VALUES;
    floats[out] = meta[tile] + (packed[from] / STEPS) * meta[tile + 4];
    floats[out + 1] = meta[tile + 1] + (packed[from + 1] / STEPS) * meta[tile + 5];
    floats[out + 2] = meta[tile + 2] + (packed[from + 2] / STEPS) * meta[tile + 6];
    floats[out + 3] = 1;
  }
}

/** The same frame's xyz, three a site, written into `out` (`sites × 3`), for a reader on the CPU. */
export function decodeXyz(out: Float32Array, { texels: packed, tiles: meta }: Packing, layout: Layout): void {
  const { tileOf, groupSites } = layout;
  for (let at = 0; at < groupSites.length; at += 1) {
    const site = groupSites[at];
    const tile = tileOf[site] * TILE_FLOATS;
    const from = at * PACKED_VALUES;
    out[site * 3] = meta[tile] + (packed[from] / STEPS) * meta[tile + 4];
    out[site * 3 + 1] = meta[tile + 1] + (packed[from + 1] / STEPS) * meta[tile + 5];
    out[site * 3 + 2] = meta[tile + 2] + (packed[from + 2] / STEPS) * meta[tile + 6];
  }
}

/** Each site's place in the groups' order: the inverse of `groupSites`, made once a run. */
const orders = new WeakMap<Int32Array, Int32Array>();
export function orderOf(groupSites: Int32Array, sites = groupSites.length): Int32Array {
  let order = orders.get(groupSites);
  if (!order || order.length < sites) {
    order = new Int32Array(sites);
    for (let at = 0; at < groupSites.length; at += 1) order[groupSites[at]] = at;
    orders.set(groupSites, order);
  }
  return order;
}

/** Site `site`'s xyz from a packed frame, as `decodeFloats` would write it, into `out`. */
export function packedSite(packed: Uint16Array, meta: Float32Array, layout: Layout, site: number, out: Float64Array): Float64Array {
  return placedSite(packed, meta, layout.tileOf[site], orderOf(layout.groupSites)[site], out);
}

/** The xyz of the site at `place` in the groups' order, in tile `tile`, as `decodeFloats` would write it, into `out`. */
export function placedSite(packed: Uint16Array, meta: Float32Array, tile: number, place: number, out: Float64Array): Float64Array {
  const at = tile * TILE_FLOATS;
  const from = place * PACKED_VALUES;
  for (let axis = 0; axis < 3; axis += 1) out[axis] = Math.fround(meta[at + axis] + (packed[from + axis] / STEPS) * meta[at + 4 + axis]);
  return out;
}

/**
 * Pack a frame's floats (`data`, four a texel) into `packing`. The tiles' ranges are `boxes` (`tiles × 6`, least
 * then greatest xyz) where the composer has them, else measured; a site outside the range it was given is never
 * clamped: the ranges are measured and it is packed again.
 */
export function pack(data: Float32Array, layout: Layout, packing: Packing, boxes?: Float32Array): void {
  const ranges = boxes && boxes.length >= layout.tiles * 6 ? boxes : measured(data, layout);
  if (!integers(data, layout, packing, ranges)) integers(data, layout, packing, measured(data, layout));
}

/** Each tile's least and greatest xyz at the frame, `tiles × 6`. */
function measured(data: Float32Array, { tileOf, tiles }: Layout): Float64Array {
  const out = new Float64Array(tiles * 6);
  for (let tile = 0; tile < tiles; tile += 1) {
    out.fill(Infinity, tile * 6, tile * 6 + 3);
    out.fill(-Infinity, tile * 6 + 3, tile * 6 + 6);
  }
  for (let site = 0; site < tileOf.length; site += 1) {
    const tile = tileOf[site] * 6;
    for (let axis = 0; axis < 3; axis += 1) {
      const value = data[site * 4 + axis];
      if (value < out[tile + axis]) out[tile + axis] = value;
      if (value > out[tile + 3 + axis]) out[tile + 3 + axis] = value;
    }
  }
  return out;
}

/** The integers from the tiles' `ranges`; false, the packing unfinished, at the first site outside its tile's range. */
function integers(
  data: Float32Array,
  { tileOf, groupSites, tiles }: Layout,
  { texels: out, tiles: meta }: { texels: Uint16Array; tiles: Float32Array },
  ranges: ArrayLike<number>,
): boolean {
  // The origin and span stored as float32, as the card decodes with them, and the integers rounded from those.
  const origin = new Float64Array(tiles * 3);
  const inverse = new Float64Array(tiles * 3);
  for (let tile = 0; tile < tiles; tile += 1) {
    const empty = !(ranges[tile * 6] <= ranges[tile * 6 + 3]);
    for (let axis = 0; axis < 3; axis += 1) {
      const extent = empty ? 0 : ranges[tile * 6 + 3 + axis] - ranges[tile * 6 + axis];
      meta[tile * TILE_FLOATS + axis] = empty ? 0 : ranges[tile * 6 + axis];
      origin[tile * 3 + axis] = meta[tile * TILE_FLOATS + axis];
      // An axis of one point, or a tile of none, has no span: its sites are at its origin.
      meta[tile * TILE_FLOATS + 4 + axis] = extent > 0 ? extent : 0;
      inverse[tile * 3 + axis] = extent > 0 ? STEPS / meta[tile * TILE_FLOATS + 4 + axis] : 0;
    }
  }
  for (let at = 0; at < groupSites.length; at += 1) {
    const site = groupSites[at];
    const from = tileOf[site] * 3;
    for (let axis = 0; axis < 3; axis += 1) {
      const scale = inverse[from + axis];
      const value = data[site * 4 + axis];
      const q = (value - origin[from + axis]) * scale + 0.5;
      if (!(q >= 0 && q < STEPS + 1)) return false;
      if (scale === 0 && value !== origin[from + axis]) return false;
      // Truncated, the half added: rounded. A float32 span a hair short of the extent leaves the greatest at 65535.
      out[at * PACKED_VALUES + axis] = q >= STEPS ? STEPS : q | 0;
    }
  }
  return true;
}

/** Half a 65535th of the largest span of any tile on any axis: the most a site packed from floats is off. */
export function halfStep(meta: Float32Array): number {
  let span = 0;
  for (let at = 4; at < meta.length; at += TILE_FLOATS) span = Math.max(span, meta[at], meta[at + 1], meta[at + 2]);
  return span / STEPS / 2;
}

/** Site `site`'s xyz as the card decodes it, in float32 as the card does: for checks. */
export function unpackSite(texels: Uint16Array, tiles: Float32Array, layout: Layout, site: number): [number, number, number] {
  const tile = layout.tileOf[site] * TILE_FLOATS;
  const from = orderOf(layout.groupSites)[site] * PACKED_VALUES;
  const f = Math.fround;
  const at = (axis: number) => f(tiles[tile + axis] + f(texels[from + axis] * f(tiles[tile + 4 + axis] / STEPS)));
  return [at(0), at(1), at(2)];
}
