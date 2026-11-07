import { afterEach, describe, expect, it, vi } from "vitest";
import { noteOf, readChunk, sumInPlace, type MemberTiles } from "../src/state/stream-pieces";
import { texelWindow } from "../src/state/stream-texels";
import type { Composer } from "../src/state/stream-composer";
import { driveFrames } from "../src/viewer/drive-frames";

/** A `CVC4` chunk of one tile and `members` sites over `frames` frames, deltas from a seed. */
function chunkBytes(frames: number, members: number, seed: number): ArrayBuffer {
  const values = frames * members * 3;
  const bytes = new ArrayBuffer(24 + 28 + frames * 12 + values * 2);
  const view = new DataView(bytes);
  "CVC4".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
  [3, 0, frames, members, 1].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
  new Uint32Array(bytes, 24, 1).set([0]);
  new Float32Array(bytes, 28, 6).set([-2, -3, -4, 5, 6, 7]);
  const planes = new Uint8Array(bytes, 24 + 28 + frames * 12, values * 2);
  let state = seed;
  for (let at = 0; at < planes.length; at += 1) planes[at] = (state = (state * 1103515245 + 12345) % 2 ** 31) % 256;
  return bytes;
}

describe("a chunk read in place", () => {
  it("holds the same sites, boxes and extent as one read into arrays of its own, in the bytes it came in", () => {
    const members = 5;
    const groupSites = new Int32Array([0, 1, 2, 3, 4]);
    const tileOf = new Int32Array(5);
    const groupStarts = new Int32Array([0, 5]);
    const copied = readChunk(chunkBytes(7, members, 11), tileOf, groupSites, groupStarts).chunk;
    const bytes = chunkBytes(7, members, 11);
    const kept = readChunk(bytes, tileOf, groupSites, groupStarts, true).chunk;
    expect([...kept.sites]).toEqual([...copied.sites]);
    expect([...kept.extent]).toEqual([...copied.extent]);
    expect([...kept.boxes]).toEqual([...copied.boxes]);
    expect(kept.sites.buffer).toBe(bytes);
    expect(kept.bytes).toBe(bytes.byteLength + members * 4);
  });

  it("is summed once, by a reader beside the composer or by the composer, to the same sites", () => {
    const groupSites = new Int32Array([0, 1, 2, 3, 4]);
    const tileOf = new Int32Array(5);
    const groupStarts = new Int32Array([0, 5]);
    const read = readChunk(chunkBytes(7, 5, 11), tileOf, groupSites, groupStarts, true).chunk;
    const bytes = chunkBytes(7, 5, 11);
    sumInPlace(bytes);
    const summed = readChunk(bytes, tileOf, groupSites, groupStarts, true, undefined, true).chunk;
    expect([...summed.sites]).toEqual([...read.sites]);
  });

  it("shares one memberTile between a group's chunks in a hold, and does not count it a chunk", () => {
    const groupSites = new Int32Array([0, 1, 2, 3, 4]);
    const tileOf = new Int32Array(5);
    const groupStarts = new Int32Array([0, 5]);
    const shared: MemberTiles = new Map();
    const first = readChunk(chunkBytes(7, 5, 11), tileOf, groupSites, groupStarts, true, shared).chunk;
    const bytes = chunkBytes(7, 5, 13);
    const second = readChunk(bytes, tileOf, groupSites, groupStarts, true, shared).chunk;
    expect(second.memberTile).toBe(first.memberTile);
    expect(second.bytes).toBe(bytes.byteLength);
    expect(noteOf(bytes).note.bytes).toBe(second.bytes);
  });
});

/** A composer that answers when told to, as a worker does, recording what it was asked. */
function slowComposer(texels: number) {
  const asked: { frame: number; version: number; into: Float32Array | null }[] = [];
  const composer: Composer = {
    offThread: true,
    receive: () => undefined,
    takes: () => true,
    drop: () => undefined,
    compose: (frame, version, into) => void asked.push({ frame, version, into }),
    composeHere: () => false,
    pack: () => Promise.resolve(null),
    stop: () => undefined,
  };
  const answer = (frames: ReturnType<typeof texelWindow>) => {
    const next = asked.shift()!;
    frames.composed(next.frame, next.version, next.into ?? new Float32Array(texels * 4), new Float32Array(6));
    return next;
  };
  return { composer, asked, answer };
}

describe("the composed frames on the page", () => {
  // A cold page once held three frames composed while their pieces still arrived, all of them
  // wanted, at its limit of three; each changed as more arrived, none could be taken as it stood and none could be
  // composed again, and playing held for good, in that phase and the next.
  it("composes a wanted frame again into a buffer holding it as it no longer stands, at its limit", () => {
    // 2 M texels a frame, 32 MiB of floats: three frames are the window's limit, as M2's packed frames are.
    const texels = 1 << 21;
    const versions = [1, 1, 1, 1];
    const { composer, asked, answer } = slowComposer(texels);
    const frames = texelWindow(() => composer, (frame) => versions[frame], texels, texels);
    frames.prepare([0, 1, 2]);
    while (asked.length) answer(frames);
    expect([0, 1, 2].every((frame) => frames.ready(frame))).toBe(true);
    versions.fill(2);
    frames.prepare([0, 1, 2, 3]);
    expect(asked.map(({ frame }) => frame)).toEqual([0, 1]);
    expect(asked.every(({ into }) => into !== null)).toBe(true);
    while (asked.length) answer(frames);
    expect([0, 1, 2].every((frame) => frames.ready(frame))).toBe(true);
  });

  it("asks for two frames at a time, most urgent first, and asks for the next as each comes back", () => {
    const { composer, asked, answer } = slowComposer(4);
    const frames = texelWindow(() => composer, () => 1, 4, 4);
    frames.prepare([5, 6, 7, 8]);
    expect(asked.map(({ frame }) => frame)).toEqual([5, 6]);
    answer(frames);
    expect(asked.map(({ frame }) => frame)).toEqual([6, 7]);
    expect(frames.ready(5)).toBe(true);
    expect(frames.ready(6)).toBe(false);
  });

  it("gives a frame only as it stands now, and asks again for one that changed while it was composed", () => {
    let version = 1;
    const { composer, asked, answer } = slowComposer(4);
    const frames = texelWindow(() => composer, () => version, 4, 4);
    frames.prepare([3]);
    version = 2;
    answer(frames);
    expect(frames.take(3)).toBeNull();
    expect(asked).toEqual([expect.objectContaining({ frame: 3, version: 2 })]);
    answer(frames);
    expect(frames.take(3)).not.toBeNull();
  });

  it("composes into the buffers a texture let go, and never holds more than its limit off the card", () => {
    const { composer, asked, answer } = slowComposer(1 << 20);
    const frames = texelWindow(() => composer, () => 1, 1 << 20, 1 << 20);
    for (let frame = 0; frame < 40; frame += 1) {
      frames.prepare([frame, frame + 1, frame + 2, frame + 3]);
      while (asked.length) answer(frames);
      const taken = frames.take(frame)!;
      frames.recycle(taken.data);
      expect(frames.bytes).toBeLessThanOrEqual(6 * (1 << 20) * 16);
    }
    frames.prepare([100]);
    expect(asked[0].into).not.toBeNull();
  });

  it("counts a buffer a worker packs at 6 bytes a site and 32 a tile, takes it back, and keeps at most 32 MiB", () => {
    const floats = texelWindow(() => slowComposer(1 << 20).composer, () => 1, 1 << 20, 1 << 20);
    const { composer, asked } = slowComposer(1 << 20);
    const packed = texelWindow(() => composer, () => 1, 1 << 20, 1 << 20, { tiles: 10, tileOf: new Int32Array(1 << 20), groupSites: new Int32Array(1 << 20) });
    const frame = (1 << 20) * 6 + 10 * 32;
    packed.prepare([0, 1, 2, 3]);
    while (asked.length) {
      const next = asked.shift()!;
      packed.composed(next.frame, next.version, next.into ?? new ArrayBuffer(frame), new Float32Array(6));
    }
    expect(packed.bytes).toBeGreaterThan(0);
    expect(packed.bytes % frame).toBe(0);
    expect(packed.bytes).toBeLessThanOrEqual(32 * 2 ** 20);
    const taken = packed.take(0)!;
    expect(taken.data).toBeInstanceOf(ArrayBuffer);
    packed.recycle(taken.data);
    packed.prepare([9]);
    expect(asked[0].into).toBe(taken.data);
    floats.prepare([0]);
    expect(floats.bytes % ((1 << 20) * 16)).toBe(0);
    expect(floats.bytes % frame).not.toBe(0);
  });

  it("takes a frame's xyz out of the buffer that holds it, for a reader on the CPU", () => {
    const { composer, answer } = slowComposer(2);
    const frames = texelWindow(() => composer, () => 1, 2, 2);
    frames.prepare([0]);
    answer(frames);
    const taken = frames.take(0)!;
    taken.data.set([1, 2, 3, 1, 4, 5, 6, 1]);
    expect([...frames.frame(0)!]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(frames.frame(1)).toBeNull();
  });
});

describe("the playback clock over frames composed apart", () => {
  afterEach(() => vi.restoreAllMocks());

  function clock(ready: (stepping: boolean) => boolean) {
    let tick: FrameRequestCallback | undefined;
    vi.spyOn(performance, "now").mockReturnValue(0);
    Object.assign(window, { requestAnimationFrame: (callback: FrameRequestCallback) => ((tick = callback), 1), cancelAnimationFrame: () => undefined });
    const advanced: number[] = [];
    const phases: number[] = [];
    driveFrames((steps) => (advanced.push(steps), steps), () => 10, () => undefined, (phase) => phases.push(phase), () => false, { ready });
    return { advanced, phases, tick: (now: number) => tick!(now) };
  }

  it("moves on one data frame a present however late the present, never skipping a curve's frames", () => {
    const { advanced, phases, tick } = clock(() => true);
    tick(350);
    expect(advanced).toEqual([1]);
    expect(phases.at(-1)).toBe(1);
    tick(700);
    expect(advanced).toEqual([1, 1]);
  });

  it("stands at the end of its gap while the next frame is composed, then goes on from there at the rate asked", () => {
    let composed = false;
    const { advanced, phases, tick } = clock((stepping) => !stepping || composed);
    tick(50);
    expect(phases.at(-1)).toBeCloseTo(0.5);
    tick(150);
    tick(400);
    expect(advanced).toEqual([]);
    expect(phases.slice(-2)).toEqual([1, 1]);
    composed = true;
    tick(410);
    expect(advanced).toEqual([1]);
    expect(phases.at(-1)).toBeCloseTo(0.1);
    tick(460);
    expect(advanced).toEqual([1]);
    expect(phases.at(-1)).toBeCloseTo(0.6);
  });

  it("holds the picture as it is, owing no time, while the frames under the playhead are composed", () => {
    let composed = false;
    const { advanced, phases, tick } = clock(() => composed);
    tick(500);
    expect(phases).toEqual([]);
    composed = true;
    tick(520);
    expect(advanced).toEqual([]);
    expect(phases.at(-1)).toBeCloseTo(0.2);
  });
});
