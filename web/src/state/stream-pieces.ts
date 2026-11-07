/**
 * A chunk of a fetched sequence as the page holds it (`stream.ts`).
 *
 * It is kept at six bytes a site a frame, each site's sixteen-bit place in its
 * tile's box over the block, and a frame is turned into angstroms only when it
 * is drawn. Held as `Float32` it was twelve, and at a million sites one chunk
 * of every group held decoded would not fit what the tab may spend on frames.
 *
 * The bytes are `cavitas/studio/streams.py`'s `chunk`: a header, the chunk's
 * tiles, each tile's box over the block (low xyz, high xyz, `Float32`), each
 * tile's box at every frame in sixteen bits of that box, and each site at every
 * frame the same way, as differences from the frame before: every difference's
 * low byte, then every high byte.
 */

export interface Chunk {
  frames: number;
  /** `frames × members × 3`: each of the group's sites, a sixteen-bit place in its tile's box. */
  sites: Uint16Array;
  /** Each member's tile, as its place among `tiles`. */
  memberTile: Uint32Array;
  tiles: Uint32Array;
  /** Each tile's box over the block: low xyz, high xyz. */
  extent: Float32Array;
  /** `frames × tiles × 6`: each tile's box at every frame, in sixteen bits of its extent. */
  boxes: Uint16Array;
  /** What it costs the tab. */
  bytes: number;
}

/** A pyramid sample: each tile's shift from the first frame, `shifts[offset + tile × 3 + axis] × scale` angstroms. */
export interface Sample {
  shifts: Int32Array;
  offset: number;
  scale: number;
}

/** What the page knows of a held chunk or frame alone without holding its sites: its frames, its cost, its length as sent. */
export interface PieceNote {
  frames: number;
  bytes: number;
  length: number;
}

/** A `CVC4` piece's header: what it covers and what it costs once read (`readChunk`'s `bytes`). */
export function noteOf(bytes: ArrayBuffer): { index: number; group: number; note: PieceNote } {
  const view = new DataView(bytes);
  const frames = view.getUint32(12, true);
  const members = view.getUint32(16, true);
  const tiles = view.getUint32(20, true);
  // `memberTile` is kept once a group by a hold that shares it (`MemberTiles`), so it is not counted a chunk.
  const cost = 24 + frames * members * 6 + tiles * 28 + frames * tiles * 12;
  return { index: view.getUint32(4, true), group: view.getUint32(8, true), note: { frames, bytes: cost, length: bytes.byteLength } };
}

let scratch = new Uint16Array(0);
const scratchOf = (values: number) => (scratch.length >= values ? scratch : (scratch = new Uint16Array(values))).subarray(0, values);

/**
 * Each group's members' tiles, as places among its chunk's tiles: the same for every chunk of the group whose tiles
 * are the same, so a hold keeps one a group rather than one a chunk (16 kB a chunk at M2, 36 MB over its 2,176).
 */
export type MemberTiles = Map<number, { tiles: Uint32Array; memberTile: Uint32Array }>;

const sameTiles = (a: Uint32Array, b: Uint32Array) => a.length === b.length && a.every((tile, at) => tile === b[at]);

/**
 * Read a `CVC4` chunk: its deltas put back together and summed, its small parts copied out of the bytes that came.
 * `inPlace` reads it into those bytes instead, which become the chunk's own: a worker handed its own copy of a
 * piece then holds it at its own size, with nothing left over for the collector. `shared` gives a group's chunks
 * one `memberTile` between them. `summed`: the bytes were read in place before (`readChunk` in a store reader), so
 * the sites are already summed and only the small parts are read.
 */
export function readChunk(
  bytes: ArrayBuffer,
  tileOf: Int32Array,
  groupSites: Int32Array,
  groupStarts: Int32Array,
  inPlace = false,
  shared?: MemberTiles,
  summed = false,
): { index: number; group: number; chunk: Chunk } {
  const view = new DataView(bytes);
  const index = view.getUint32(4, true);
  const group = view.getUint32(8, true);
  const frames = view.getUint32(12, true);
  const members = view.getUint32(16, true);
  const tileCount = view.getUint32(20, true);
  const part = (from: number, to: number) => (inPlace ? bytes : bytes.slice(from, to));
  const at0 = (from: number) => (inPlace ? from : 0);
  const tiles = new Uint32Array(part(24, 24 + tileCount * 4), at0(24), tileCount);
  const extent = new Float32Array(part(24 + tileCount * 4, 24 + tileCount * 28), at0(24 + tileCount * 4), tileCount * 6);
  const boxesAt = 24 + tileCount * 28;
  const boxes = new Uint16Array(part(boxesAt, boxesAt + frames * tileCount * 12), at0(boxesAt), frames * tileCount * 6);
  const values = frames * members * 3;
  const planesAt = boxesAt + frames * tileCount * 12;
  const sites = inPlace ? new Uint16Array(bytes, planesAt, values) : sumPlanes(bytes, planesAt, values, members * 3, new Uint16Array(values));
  if (inPlace && !summed) sumInPlace(bytes);
  const known = shared?.get(group);
  const memberTile = known && known.memberTile.length === members && sameTiles(known.tiles, tiles)
    ? known.memberTile : membersTiles(tiles, members, tileOf, groupSites, groupStarts[group]);
  if (shared && memberTile !== known?.memberTile) shared.set(group, { tiles: tiles.slice(), memberTile });
  return {
    index,
    group,
    chunk: {
      frames,
      sites,
      memberTile,
      tiles,
      extent,
      boxes,
      bytes: (inPlace ? bytes.byteLength : sites.byteLength + tiles.byteLength + extent.byteLength + boxes.byteLength) + (shared ? 0 : memberTile.byteLength),
    },
  };
}

/** The planes at `planesAt` (every low byte, then every high byte) summed a frame onto the one before, into `out`. */
function sumPlanes(bytes: ArrayBuffer, planesAt: number, values: number, stride: number, out: Uint16Array): Uint16Array {
  const planes = new Uint8Array(bytes, planesAt, values * 2);
  for (let at = 0; at < values; at += 1) out[at] = (at < stride ? 0 : out[at - stride]) + (planes[at] | (planes[values + at] << 8));
  return out;
}

/**
 * A `CVC4` chunk's planes summed in its own bytes, its sites left there as 16-bit places, as `readChunk` in place
 * leaves them: so a reader of the store can do this work beside the composer, which then reads it `summed`.
 */
export function sumInPlace(bytes: ArrayBuffer): void {
  const view = new DataView(bytes);
  const frames = view.getUint32(12, true);
  const members = view.getUint32(16, true);
  const tileCount = view.getUint32(20, true);
  const values = frames * members * 3;
  const planesAt = 24 + tileCount * 28 + frames * tileCount * 12;
  // The sums go through a scratch array and then over the planes they were summed from.
  new Uint16Array(bytes, planesAt, values).set(sumPlanes(bytes, planesAt, values, members * 3, scratchOf(values)));
}

function membersTiles(tiles: Uint32Array, members: number, tileOf: Int32Array, groupSites: Int32Array, first: number): Uint32Array {
  const tileAt = new Map<number, number>();
  tiles.forEach((tile, at) => tileAt.set(tile, at));
  const memberTile = new Uint32Array(members);
  for (let member = 0; member < members; member += 1) memberTile[member] = tileAt.get(tileOf[groupSites[first + member]]) ?? 0;
  return memberTile;
}

/** The byte length of a chunk as the kernel sent it, which `packChunk` writes. */
export const packedLength = (chunk: Chunk) =>
  24 + chunk.tiles.length * 28 + chunk.frames * chunk.tiles.length * 12 + chunk.sites.length * 2;

/** A chunk held as `readChunk` made it, written back to the bytes the kernel sent, byte for byte. */
export function packChunk(chunk: Chunk, index: number, group: number): ArrayBuffer {
  const { frames, sites, memberTile, tiles, extent, boxes } = chunk;
  const tileCount = tiles.length;
  const values = sites.length;
  const bytes = new ArrayBuffer(packedLength(chunk));
  const view = new DataView(bytes);
  "CVC4".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
  [index, group, frames, memberTile.length, tileCount].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
  new Uint32Array(bytes, 24, tileCount).set(tiles);
  new Float32Array(bytes, 24 + tileCount * 4, tileCount * 6).set(extent);
  new Uint16Array(bytes, 24 + tileCount * 28, boxes.length).set(boxes);
  const planes = new Uint8Array(bytes, 24 + tileCount * 28 + frames * tileCount * 12, values * 2);
  const stride = memberTile.length * 3;
  for (let at = 0; at < values; at += 1) {
    const step = (sites[at] - (at < stride ? 0 : sites[at - stride])) & 0xffff;
    planes[at] = step & 0xff;
    planes[values + at] = step >> 8;
  }
  return bytes;
}

/** Write frame `within` of the chunk into `out` (`sites × stride`, xyz first), at each member's site. */
export function placeChunk(chunk: Chunk, within: number, out: Float32Array, groupSites: Int32Array, first: number, stride = 3): void {
  const { sites, memberTile, extent } = chunk;
  const members = memberTile.length;
  const from = within * members * 3;
  // Each tile's low corner and span, worked out once a call rather than once a site; the span is a `Float32`
  // value, as it was when a chunk was decoded on arrival.
  const tiles = extent.length / 6;
  const lows = spanScratch(tiles * 6);
  for (let tile = 0; tile < tiles; tile += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      lows[tile * 6 + axis] = extent[tile * 6 + axis];
      lows[tile * 6 + 3 + axis] = Math.fround(extent[tile * 6 + 3 + axis] - extent[tile * 6 + axis]);
    }
  }
  for (let member = 0; member < members; member += 1) {
    const box = memberTile[member] * 6;
    const site = groupSites[first + member] * stride;
    const at = from + member * 3;
    out[site] = lows[box] + (sites[at] / 65535) * lows[box + 3];
    out[site + 1] = lows[box + 1] + (sites[at + 1] / 65535) * lows[box + 4];
    out[site + 2] = lows[box + 2] + (sites[at + 2] / 65535) * lows[box + 5];
  }
}

let spans = new Float64Array(0);
const spanScratch = (length: number) => (spans.length >= length ? spans : (spans = new Float64Array(length)));

/** Write each of the chunk's tiles' boxes at frame `within` into `out` (`tiles × 6`). */
export function placeChunkBoxes(chunk: Chunk, within: number, out: Float32Array): void {
  const { tiles, extent, boxes } = chunk;
  const count = tiles.length;
  for (let at = 0; at < count; at += 1) {
    const from = (within * count + at) * 6;
    for (let corner = 0; corner < 6; corner += 1) {
      const low = extent[at * 6 + (corner % 3)];
      out[tiles[at] * 6 + corner] = low + (boxes[from + corner] / 65535) * (extent[at * 6 + 3 + (corner % 3)] - low);
    }
  }
}

/** Each tile's box in `positions` (`sites × 3`), `tiles × 6`: min xyz, max xyz. */
export function boxesOf(positions: Float32Array, tileOf: Int32Array, tiles: number): Float32Array {
  const out = new Float32Array(tiles * 6);
  for (let tile = 0; tile < tiles; tile += 1) {
    out.fill(Infinity, tile * 6, tile * 6 + 3);
    out.fill(-Infinity, tile * 6 + 3, tile * 6 + 6);
  }
  for (let site = 0; site < tileOf.length; site += 1) {
    const at = tileOf[site] * 6;
    for (let axis = 0; axis < 3; axis += 1) {
      const value = positions[site * 3 + axis];
      if (value < out[at + axis]) out[at + axis] = value;
      if (value > out[at + 3 + axis]) out[at + 3 + axis] = value;
    }
  }
  return out;
}

/** Each group's piece holding a frame, and the frame's place in it; none for a group not held. */
export type Held = readonly (readonly [Chunk, number] | undefined)[];

/**
 * A frame as exact as what has arrived: every site moved by its tile's pyramid sample from the first frame,
 * then every group whose piece is held (`held`, by group) placed exactly. Written into `into` where given,
 * `stride` floats a site with xyz first (4 for a position texture's own buffer); a frame whose every group is
 * held is placed alone, since that writes every site.
 */
export function composeFrame(
  reference: Float32Array,
  tileOf: Int32Array,
  sample: Sample | null,
  held: Held,
  groupSites: Int32Array,
  groupStarts: Int32Array,
  into?: Float32Array,
  stride = 3,
): Float32Array {
  const whole = held.length > 0 && held.every((piece) => piece !== undefined);
  const out = into ?? new Float32Array(reference);
  if (into && !whole) {
    if (stride === 3) out.set(reference);
    else for (let site = 0; site < tileOf.length; site += 1) {
      out[site * stride] = reference[site * 3];
      out[site * stride + 1] = reference[site * 3 + 1];
      out[site * stride + 2] = reference[site * 3 + 2];
    }
  }
  if (sample && !whole) {
    const { shifts, offset, scale } = sample;
    for (let site = 0; site < tileOf.length; site += 1) {
      const at = offset + tileOf[site] * 3;
      out[site * stride] += shifts[at] * scale;
      out[site * stride + 1] += shifts[at + 1] * scale;
      out[site * stride + 2] += shifts[at + 2] * scale;
    }
  }
  held.forEach((piece, group) => {
    if (piece) placeChunk(piece[0], piece[1], out, groupSites, groupStarts[group], stride);
  });
  return out;
}

/** The same frame's tile boxes, from the first frame's (`referenceBoxes`) as `composeFrame` composes its sites. */
export function composeFrameBoxes(
  referenceBoxes: Float32Array,
  sample: Sample | null,
  held: Held,
): Float32Array {
  const out = new Float32Array(referenceBoxes);
  if (sample) {
    const { shifts, offset, scale } = sample;
    for (let tile = 0; tile < referenceBoxes.length / 6; tile += 1) {
      for (let axis = 0; axis < 3; axis += 1) {
        const shift = shifts[offset + tile * 3 + axis] * scale;
        out[tile * 6 + axis] += shift;
        out[tile * 6 + 3 + axis] += shift;
      }
    }
  }
  for (const piece of held) if (piece) placeChunkBoxes(piece[0], piece[1], out);
  return out;
}

/** A chunk or a frame alone the page knows it holds: its note, and the chunk (or frame) and group it is. */
export type HeldNote = PieceNote & { index: number; group: number };
