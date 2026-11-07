import { describe, expect, it } from "vitest";
import { placeChunk, placeChunkBoxes, readChunk } from "../src/state/stream-pieces";
import { streamFor } from "../src/state/stream";

/**
 * A chunk of random sixteen-bit places, as `streams.py` writes one before it is gzipped (`CVC4`: each delta's low
 * byte, then each high byte), and the same chunk as it was written before (`CVC3`: the deltas whole).
 */
function written(frames: number, tileOfMember: number[], tiles: number[], seed: number) {
  let state = seed;
  const random = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const members = tileOfMember.length;
  const bytes = new ArrayBuffer(24 + tiles.length * 28 + frames * tiles.length * 12 + frames * members * 6);
  const view = new DataView(bytes);
  "CVC4".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
  [7, 0, frames, members, tiles.length].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
  new Uint32Array(bytes, 24, tiles.length).set(tiles);
  const extent = new Float32Array(bytes, 24 + tiles.length * 4, tiles.length * 6);
  tiles.forEach((_, at) => {
    for (let axis = 0; axis < 3; axis += 1) {
      extent[at * 6 + axis] = 40 * random() - 20;
      extent[at * 6 + 3 + axis] = extent[at * 6 + axis] + 9 * random();
    }
  });
  const boxes = new Uint16Array(bytes, 24 + tiles.length * 28, frames * tiles.length * 6);
  boxes.forEach((_, at) => (boxes[at] = Math.floor(65536 * random())));
  const before = bytes.slice(0);
  const at = 24 + tiles.length * 28 + frames * tiles.length * 12;
  const deltas = new Uint16Array(before, at, frames * members * 3);
  deltas.forEach((_, index) => (deltas[index] = Math.floor(65536 * random())));
  const planes = new Uint8Array(bytes, at, deltas.length * 2);
  deltas.forEach((delta, index) => ((planes[index] = delta & 0xff), (planes[deltas.length + index] = delta >> 8)));
  return { bytes, before };
}

/** What the page drew from a `CVC3` chunk before: every frame decoded to `Float32` on arrival. */
function decodedOnArrival(bytes: ArrayBuffer, tileOf: Int32Array, groupSites: Int32Array) {
  const view = new DataView(bytes);
  const frames = view.getUint32(12, true);
  const members = view.getUint32(16, true);
  const tileCount = view.getUint32(20, true);
  const tiles = new Uint32Array(bytes.slice(24, 24 + tileCount * 4));
  const extent = new Float32Array(bytes.slice(24 + tileCount * 4, 24 + tileCount * 28));
  const tileAt = new Map<number, number>();
  tiles.forEach((tile, at) => tileAt.set(tile, at));
  const quantizedBoxes = new Uint16Array(bytes, 24 + tileCount * 28, frames * tileCount * 6);
  const boxes = new Float32Array(frames * tileCount * 6);
  for (let at = 0; at < boxes.length; at += 1) {
    const tile = Math.floor(at / 6) % tileCount;
    const axis = at % 3;
    const low = extent[tile * 6 + axis];
    boxes[at] = low + (quantizedBoxes[at] / 65535) * (extent[tile * 6 + 3 + axis] - low);
  }
  const deltas = new Uint16Array(bytes, 24 + tileCount * 28 + frames * tileCount * 12, frames * members * 3);
  const lows = new Float32Array(members * 3);
  const spans = new Float32Array(members * 3);
  for (let member = 0; member < members; member += 1) {
    const tile = tileAt.get(tileOf[groupSites[member]]) ?? 0;
    for (let axis = 0; axis < 3; axis += 1) {
      lows[member * 3 + axis] = extent[tile * 6 + axis];
      spans[member * 3 + axis] = extent[tile * 6 + 3 + axis] - extent[tile * 6 + axis];
    }
  }
  const positions = new Float32Array(frames * members * 3);
  const running = new Uint16Array(members * 3);
  for (let frame = 0; frame < frames; frame += 1) {
    for (let at = 0; at < members * 3; at += 1) {
      running[at] = (running[at] + deltas[frame * members * 3 + at]) & 0xffff;
      positions[frame * members * 3 + at] = lows[at] + (running[at] / 65535) * spans[at];
    }
  }
  return { positions, boxes, tiles };
}

describe("a chunk kept in sixteen bits", () => {
  const tiles = [4, 9, 2];
  const tileOfMember = [9, 9, 4, 2, 2, 2, 4];
  const groupSites = new Int32Array([5, 0, 3, 6, 1, 2, 4]);
  const tileOf = new Int32Array(7);
  groupSites.forEach((site, member) => (tileOf[site] = tileOfMember[member]));
  const frames = 9;

  it("draws every frame's sites and boxes to the bit, as the chunk decoded on arrival did", () => {
    for (const seed of [1, 2, 3]) {
      const { bytes, before: old } = written(frames, tileOfMember, tiles, seed);
      const before = decodedOnArrival(old, tileOf, groupSites);
      const { chunk } = readChunk(bytes, tileOf, groupSites, new Int32Array([0, 7]));
      for (let within = 0; within < frames; within += 1) {
        const out = new Float32Array(7 * 3);
        placeChunk(chunk, within, out, groupSites, 0);
        const drawn = new Float32Array(7 * 3);
        groupSites.forEach((site, member) => drawn.set(before.positions.subarray((within * 7 + member) * 3, (within * 7 + member + 1) * 3), site * 3));
        expect(new Uint32Array(out.buffer)).toEqual(new Uint32Array(drawn.buffer));
        const boxes = new Float32Array(10 * 6);
        placeChunkBoxes(chunk, within, boxes);
        const kept = new Float32Array(10 * 6);
        before.tiles.forEach((tile, at) => kept.set(before.boxes.subarray((within * 3 + at) * 6, (within * 3 + at + 1) * 6), tile * 6));
        expect(new Uint32Array(boxes.buffer)).toEqual(new Uint32Array(kept.buffer));
      }
    }
  });

  it("holds six bytes a site a frame, beside its boxes and a word a member", () => {
    const { bytes } = written(frames, tileOfMember, tiles, 4);
    const { chunk } = readChunk(bytes, tileOf, groupSites, new Int32Array([0, 7]));
    expect(chunk.sites.byteLength).toBe(frames * 7 * 6);
    expect(chunk.bytes).toBe(bytes.byteLength - 24 + 7 * 4);
    expect(chunk.sites.buffer).not.toBe(bytes);
  });
});

describe("the chunks a played curve reads", () => {
  /** One site of one tile, a single frame of group 0 as `frame/<index>/0` answers it. */
  function framePiece(index: number): ArrayBuffer {
    const bytes = new ArrayBuffer(24 + 4 + 24 + 12 + 6);
    const view = new DataView(bytes);
    "CVC4".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
    [index, 0, 1, 1, 1].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
    new Float32Array(bytes, 28, 6).set([0, 0, 0, 1, 1, 1]);
    return bytes;
  }

  /**
   * A stream of one group over 64 frames in chunks of 8, whose requests are recorded, in order: the frame under
   * the playhead is answered, chunks are refused.
   */
  function streamAt(frame: number, direction: number) {
    const asked: string[] = [];
    const site = (values: number[]) => Buffer.from(new Int32Array(values).buffer).toString("base64");
    (globalThis as Record<string, unknown>).window = { ...(globalThis.window as object), atob };
    globalThis.fetch = ((url: string) => {
      const path = url.split("/").slice(-3).join("/");
      asked.push(path);
      if (path.startsWith("frame/")) return Promise.resolve(new Response(framePiece(Number(path.split("/")[1]))));
      return Promise.reject(new Error("no kernel here"));
    }) as typeof fetch;
    const stream = streamFor(
      { token: "t", urls: ["frames"], block: 64, chunk: 8, levels: 0, tiles: 1, tileOf: site([0]), groupSites: site([0]),
        groupStarts: site([0, 1]), groupOfTile: site([0]), shiftScale: 64, matchTolerance: 1 },
      64, 1, new Float32Array(3));
    asked.length = 0;
    stream.aim(frame, direction);
    return new Promise<string[]>((done) => setTimeout(() => done(asked.filter((path) => !path.startsWith("shifts/"))), 20));
  }

  it("asks, aimed at a chunk's first frame, for that frame alone, then the chunk behind it that the curve's first two frames lie in", async () => {
    expect((await streamAt(32, 1)).slice(0, 4)).toEqual(["frame/32/0", "chunk/4/0", "chunk/3/0", "chunk/5/0"]);
  });

  it("asks, played backwards onto a chunk's last frame, for that frame alone, then the chunk past it", async () => {
    expect((await streamAt(39, -1)).slice(0, 4)).toEqual(["frame/39/0", "chunk/4/0", "chunk/5/0", "chunk/3/0"]);
  });
});
