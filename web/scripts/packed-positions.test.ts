import { describe, expect, it } from "vitest";
import { decodeFloats, decodeXyz, pack, packedBytes, packingOf, placePacked, STEPS, unpackSite, type Layout } from "../src/viewer/gl/packed-positions";
import { placeChunk, type Chunk } from "../src/state/stream-pieces";
import { positionsFor, shapeOf, type Packed, type RowSender } from "../src/viewer/gl/positions";
import { pathWeights } from "../src/viewer/glide";

/** `frames` of `xyz` (sites × 3) as the composer's buffers hold them, packed by `tileOf`. */
function packedFrames(frames: Float64Array[], layout: Layout) {
  const { tileOf, tiles } = layout;
  const sites = tileOf.length;
  return frames.map((xyz) => {
    const data = new Float32Array(sites * 4);
    for (let site = 0; site < sites; site += 1) {
      data.set([xyz[site * 3], xyz[site * 3 + 1], xyz[site * 3 + 2], 1], site * 4);
    }
    const packing = packingOf(new ArrayBuffer(packedBytes(sites, tiles)), sites, tiles)!;
    pack(data, layout, packing);
    return { data, packing };
  });
}

/** The largest extent of any tile at one frame, which bounds its error at half of it over the steps. */
function largestExtent(xyz: Float64Array, tileOf: Int32Array, tiles: number): number {
  const low = new Float64Array(tiles * 3).fill(Infinity);
  const high = new Float64Array(tiles * 3).fill(-Infinity);
  tileOf.forEach((tile, site) => {
    for (let axis = 0; axis < 3; axis += 1) {
      low[tile * 3 + axis] = Math.min(low[tile * 3 + axis], xyz[site * 3 + axis]);
      high[tile * 3 + axis] = Math.max(high[tile * 3 + axis], xyz[site * 3 + axis]);
    }
  });
  let most = 0;
  for (let at = 0; at < tiles * 3; at += 1) most = Math.max(most, high[at] - low[at]);
  return most;
}

describe("a frame packed at six bytes a site", () => {
  // 64 sites in 4 tiles of 8 A bricks in a 40 A cell; tile 3 holds a molecule of four atoms walking across the cell
  // face at x = 40 and wrapped back into the cell, so at some frames it spans the whole cell.
  const cell = 40;
  const sites = 64;
  const tiles = 4;
  const tileOf = new Int32Array(sites).map((_, site) => Math.min(3, Math.floor(site / 16)));
  // The groups' order is not the sites': two groups, the odd sites then the even.
  const groupSites = new Int32Array(sites).map((_, at) => (at < sites / 2 ? 2 * at + 1 : 2 * (at - sites / 2)));
  const layout: Layout = { tileOf, groupSites, tiles };
  const frames: Float64Array[] = [];
  for (let frame = 0; frame < 8; frame += 1) {
    const xyz = new Float64Array(sites * 3);
    for (let site = 0; site < sites; site += 1) {
      const tile = tileOf[site];
      xyz[site * 3] = 8 * tile + ((site * 0.37) % 8) + 0.01 * frame;
      xyz[site * 3 + 1] = 8 + ((site * 0.71) % 8);
      xyz[site * 3 + 2] = 16 + ((site * 0.13) % 8);
    }
    for (let atom = 0; atom < 4; atom += 1) {
      const site = 48 + atom;
      xyz[site * 3] = (37 + 0.9 * frame + 0.4 * atom) % cell;
    }
    frames.push(xyz);
  }
  const packed = packedFrames(frames, layout);

  it("puts every site within half a step of its tile's largest extent, a wrapped molecule's tile included", () => {
    let wrapped = false;
    frames.forEach((xyz, frame) => {
      const extent = largestExtent(xyz, tileOf, tiles);
      if (extent > cell / 2) wrapped = true;
      // Half a step, and the float32 rounding of the decode at these coordinates (2^-24 of 40 A at most).
      const bound = extent / (2 * STEPS) + 40 * 2 ** -23;
      for (let site = 0; site < sites; site += 1) {
        const got = unpackSite(packed[frame].packing.texels, packed[frame].packing.tiles, layout, site);
        for (let axis = 0; axis < 3; axis += 1) expect(Math.abs(got[axis] - xyz[site * 3 + axis])).toBeLessThanOrEqual(bound);
      }
    });
    expect(wrapped).toBe(true);
  });

  it("measures the ranges again where the boxes it was given leave a site out, rather than clamp it", () => {
    const xyz = frames[3];
    const data = new Float32Array(sites * 4);
    for (let site = 0; site < sites; site += 1) data.set([xyz[site * 3], xyz[site * 3 + 1], xyz[site * 3 + 2], 1], site * 4);
    const short = new Float32Array(tiles * 6);
    for (let tile = 0; tile < tiles; tile += 1) short.set([8 * tile, 8, 16, 8 * tile + 1, 9, 17], tile * 6);
    const { texels, tiles: meta } = packingOf(new ArrayBuffer(packedBytes(sites, tiles)), sites, tiles)!;
    pack(data, layout, { texels, tiles: meta }, short);
    const bound = largestExtent(xyz, tileOf, tiles) / (2 * STEPS) + 40 * 2 ** -23;
    for (let site = 0; site < sites; site += 1) {
      const got = unpackSite(texels, meta, layout, site);
      for (let axis = 0; axis < 3; axis += 1) expect(Math.abs(got[axis] - xyz[site * 3 + axis])).toBeLessThanOrEqual(bound);
    }
  });

  it("draws the curve through decoded frames within the curve's own weights of the exact curve: nothing tears", () => {
    const weights = new Float64Array(4);
    let worst = 0;
    let bound = 0;
    for (let gap = 1; gap + 2 < frames.length; gap += 1) {
      const window = [gap - 1, gap, gap + 1, gap + 2];
      const extent = Math.max(...window.map((frame) => largestExtent(frames[frame], tileOf, tiles)));
      for (let tenth = 0; tenth <= 10; tenth += 1) {
        pathWeights(tenth / 10, weights);
        const spread = weights.reduce((sum, weight) => sum + Math.abs(weight), 0);
        bound = Math.max(bound, spread * (extent / (2 * STEPS) + 40 * 2 ** -23));
        for (let site = 0; site < sites; site += 1) {
          for (let axis = 0; axis < 3; axis += 1) {
            let exact = 0;
            let decoded = 0;
            window.forEach((frame, at) => {
              exact += weights[at] * frames[frame][site * 3 + axis];
              decoded += weights[at] * unpackSite(packed[frame].packing.texels, packed[frame].packing.tiles, layout, site)[axis];
            });
            worst = Math.max(worst, Math.abs(decoded - exact) / (spread * (extent / (2 * STEPS) + 40 * 2 ** -23)));
          }
        }
      }
    }
    expect(worst).toBeLessThanOrEqual(1);
    expect(bound).toBeLessThan(0.001);
  });

  it("is staged packed, sent at six bytes a texel, its buffer 6 bytes a texel and its floats the texture's own", () => {
    const many = 1_107_392;
    const [width, rows] = shapeOf(many);
    const manyTiles = 32_768;
    const manyTileOf = new Int32Array(many).map((_, site) => site % manyTiles);
    const manyOrder = new Int32Array(many).map((_, at) => at);
    const data = new ArrayBuffer(packedBytes(width * rows, manyTiles));
    expect(data.byteLength).toBe(width * rows * 6 + manyTiles * 32);
    const sent: number[] = [];
    let seen: Packed | undefined;
    const send: RowSender = (texture, _first, count) => {
      seen = texture.userData.packed as Packed;
      sent.push(count * width * 6);
      return true;
    };
    const positions = positionsFor(many, send, { tileOf: manyTileOf, groupSites: manyOrder, tiles: manyTiles });
    positions.stage(data);
    // Three presents left: the rows go over the two before the step's own, which is left free.
    expect(positions.trickle(3)).toBe(false);
    expect(positions.trickle(2)).toBe(true);
    expect(seen?.texels.length).toBe(width * rows * 3);
    expect(sent.reduce((sum, bytes) => sum + bytes, 0)).toBe(width * rows * 6);
    expect(sent.length).toBe(2);
    const reference = positions.from.image.data;
    expect(positions.swapIn(1)).toBe(null);
    expect(positions.frameOf(1)).toBe(data);
    expect(positions.data[1].length).toBe(width * rows * 4);
    expect(positions.from.userData.approximate).toBeGreaterThanOrEqual(0);
    // Staged again, the texture that left gives back no buffer of its own; the next swap gives back this frame's.
    positions.stage(new ArrayBuffer(packedBytes(width * rows, manyTiles)));
    positions.trickle(1);
    positions.trickle(1);
    expect(positions.swapIn(1)).toBe(data);
    expect(reference.length).toBe(many * 4 + (width * rows - many) * 4);
  });

  it("packs a frame its chunks hold as they hold it, and decodes the floats `placeChunk` writes", () => {
    // Two tiles of a group, 6 members, two frames; the chunk's boxes over the block are not the frame's.
    const members = 6;
    const chunk: Chunk = {
      frames: 2,
      sites: new Uint16Array(2 * members * 3).map((_, at) => (at * 9973) % 65536),
      memberTile: new Uint32Array([0, 0, 1, 1, 1, 0]),
      tiles: new Uint32Array([2, 0]),
      extent: new Float32Array([1.5, -3, 250, 9.5, 5, 251, 40, 41, 42, 271.25, 41.5, 300]),
      boxes: new Uint16Array(0),
      bytes: 0,
    };
    const groupSites = new Int32Array([5, 3, 1, 0, 2, 4]);
    const tileOf = new Int32Array([0, 0, 0, 2, 2, 2]);
    const sites = 6;
    const tiles = 3;
    const { texels, tiles: meta } = packingOf(new ArrayBuffer(packedBytes(sites, tiles)), sites, tiles)!;
    placePacked(chunk, 1, texels, meta, 0);
    const chunkLayout: Layout = { tileOf, groupSites, tiles };
    const data = new Float32Array(sites * 4);
    decodeFloats(data, { texels, tiles: meta }, chunkLayout);
    const xyz = new Float32Array(sites * 3);
    decodeXyz(xyz, { texels, tiles: meta }, chunkLayout);
    for (let site = 0; site < sites; site += 1) for (let axis = 0; axis < 3; axis += 1) expect(xyz[site * 3 + axis]).toBe(data[site * 4 + axis]);
    const plain = new Float32Array(sites * 4);
    placeChunk(chunk, 1, plain, groupSites, 0, 4);
    for (let site = 0; site < sites; site += 1) {
      for (let axis = 0; axis < 3; axis += 1) expect(data[site * 4 + axis]).toBe(plain[site * 4 + axis]);
      expect(data[site * 4 + 3]).toBe(1);
      const got = unpackSite(texels, meta, chunkLayout, site);
      // The card decodes the chunk's own integers: off by the float32 rounding of the decode alone.
      for (let axis = 0; axis < 3; axis += 1) expect(Math.abs(got[axis] - data[site * 4 + axis])).toBeLessThanOrEqual(4 * 300 * 2 ** -24);
    }
  });
});
