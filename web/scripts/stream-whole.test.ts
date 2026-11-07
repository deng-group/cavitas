/**
 * A frame sent whole (`state/stream-whole-frames.ts`, the kernel's `CVW2` and its block's `CVB1`): placed into a buffer's
 * packing as the card reads it, its boxes and its floats as the card decodes them; what a machine holds of such a
 * run; and the frames a playhead needs before its next step.
 */
import { describe, expect, it } from "vitest";
import { composeWhole, placeWhole, readBoxes, readWhole, wholeBoxes } from "../src/state/stream-whole-frames";
import { wholeBound } from "../src/state/stream-whole";
import { chunksWanted } from "../src/state/stream-plan";
import { packedBytes, packingOf, unpackSite } from "../src/viewer/gl/packed-positions";

const SITES = 6;
const TILES = 2;
const layout = { tileOf: Int32Array.from([0, 1, 0, 1, 0, 1]), groupSites: Int32Array.from([5, 4, 3, 2, 1, 0]), tiles: TILES };

function header(bytes: ArrayBuffer, magic: string, values: number[]): void {
  new Uint8Array(bytes, 0, 4).set([...magic].map((c) => c.charCodeAt(0)));
  values.forEach((value, at) => new DataView(bytes).setUint32(4 + at * 4, value, true));
}

/** Frame 7 of block 0 as the kernel writes it, and block 0's boxes. */
function sent(): { frame: ArrayBuffer; boxes: ArrayBuffer } {
  const frame = new ArrayBuffer(16 + SITES * 6);
  header(frame, "CVW2", [7, SITES, 0]);
  new Uint16Array(frame, 16, SITES * 3).set(Array.from({ length: SITES * 3 }, (_, at) => at * 3000));
  const boxes = new ArrayBuffer(16 + TILES * 32);
  header(boxes, "CVB1", [0, TILES, 0]);
  new Float32Array(boxes, 16, TILES * 8).set([1, 2, 3, 0, 4, 5, 6, 0, -1, -2, -3, 0, 2, 2, 2, 0]);
  return { frame, boxes };
}

describe("a frame sent whole", () => {
  it("is placed into a buffer's packing as the card reads it, its floats left to be written", () => {
    const { frame, boxes: boxBytes } = sent();
    const whole = readWhole(frame);
    const boxes = readBoxes(boxBytes);
    expect([whole.frame, whole.block, boxes.block]).toEqual([7, 0, 0]);
    const texels = 8;
    const packing = packingOf(new ArrayBuffer(packedBytes(texels, TILES)), texels, TILES)!;
    placeWhole(whole, boxes, packing.texels, packing.tiles);
    const out = new Float32Array(SITES * 3);
    composeWhole(whole, boxes, layout.tileOf, layout.groupSites, out, 3);
    for (let site = 0; site < SITES; site += 1) {
      const card = unpackSite(packing.texels, packing.tiles, layout, site);
      for (let axis = 0; axis < 3; axis += 1) expect(out[site * 3 + axis]).toBeCloseTo(card[axis], 4);
    }
    expect([...wholeBoxes(boxes)]).toEqual([1, 2, 3, 5, 7, 9, -1, -2, -3, 1, 0, -1]);
  });
});

describe("what a machine holds of a run read whole", () => {
  it("is 256 MiB at 8 GB or less, which every desktop Chrome reports, and an eighth of the memory above it", () => {
    expect(wholeBound(undefined)).toBe(2 ** 28);
    expect(wholeBound(4)).toBe(2 ** 28);
    expect(wholeBound(8)).toBe(2 ** 28);
    expect(wholeBound(32)).toBe(4 * 2 ** 30);
  });
});

describe("the frames a playhead needs", () => {
  it("are the one under it and those its next step reads, before any further ahead, at one frame a chunk", () => {
    expect(chunksWanted({ frame: 10, way: 1, count: 64 }, 1, 2).slice(0, 4)).toEqual([10, 11, 12, 9]);
    expect(chunksWanted({ frame: 10, way: -1, count: 64 }, 1, 2).slice(0, 4)).toEqual([10, 9, 8, 11]);
  });
});
