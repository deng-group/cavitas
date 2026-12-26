import { afterEach, describe, expect, it, vi } from "vitest";
import { texelWindow } from "../src/state/stream-texels";
import { onward } from "../src/state/stream-plan";
import type { Composer } from "../src/state/stream-composer";
import type { FrameStream } from "../src/state/stream-types";
import type { Frames } from "../src/state/playback";
import { positionsFor, shapeOf, SLICE_BYTES, type RowSender } from "../src/viewer/gl/positions";
import type { DataTexture } from "three";
import { playbackFor } from "../src/viewer/playback";
import { driveFrames } from "../src/viewer/drive-frames";
import { stagingFor } from "../src/viewer/playback-staging";

/**
 * A looping fetched run of `count` frames, every frame held, played at 30 frames a second through the real clock,
 * driver and texel window, with a worker that composes one frame at a time in `composeMs` and a display presenting
 * every `present` ms. The clock's callbacks do what `Viewport.tsx` does with them.
 */
function play(options: {
  sites: number; count: number; present: number; composeMs: number; presents: number; fromLast?: boolean; send?: RowSender; packed?: boolean;
}) {
  const { sites, count, present, composeMs } = options;
  let now = 0;
  let workerFree = 0;
  const jobs: { done: number; frame: number; version: number; into: Float32Array | null }[] = [];
  /** Frames asked to be composed into a new buffer rather than one let go. */
  let fresh = 0;
  const composer: Composer = {
    offThread: true,
    receive: () => undefined,
    drop: () => undefined,
    compose(frame, version, into) {
      workerFree = Math.max(workerFree, now) + composeMs;
      if (!into) fresh += 1;
      jobs.push({ done: workerFree, frame, version, into });
    },
    composeHere: () => false,
    pack: () => Promise.resolve(null),
    stop: () => undefined,
  };
  // Counted as M2's packed frames are, so the window holds what it holds at M2: three frames off the card.
  const texels = texelWindow(() => composer, () => 1, sites, sites, options.packed ? { tiles: 32_768, tileOf: new Int32Array(sites) } : null);
  let aimed = 0;
  let bound = 0;
  const stream = {
    offThread: true,
    prepare: (frames: readonly number[], way: number) =>
      texels.prepare(onward(frames, way, { frame: aimed, way, count, loop: true } as never, 3)),
    ready: (frame: number) => texels.ready(frame),
    take: (frame: number) => {
      const taken = texels.take(frame);
      if (taken) bound += 1;
      return taken;
    },
    recycle: (data: Float32Array, reuse?: boolean) => texels.recycle(data, reuse),
    version: () => 1,
    exact: () => true,
    aim: (frame: number) => void (aimed = frame),
  } as unknown as FrameStream;
  const sequence = {
    count, sites, positions: new Float32Array(sites * 3), present: null, labels: [], formulas: [], movingFramework: true,
    steps: [], rigidMoves: [], rigidUnits: [], frame: () => new Float32Array(sites * 3), stream,
  } as unknown as Frames;
  const scene = { phase: () => undefined, curve: () => undefined, blended: () => undefined, present: () => undefined };
  const positions = positionsFor(sites, options.send);
  const playback = playbackFor(positions, sequence, scene);
  let index = 0;
  const following = (at: number) => (at + 1) % count;
  const between = () => {
    const next = following(index);
    if (next === 0 || !playback.glide(index, next, 0.5)) playback.draw(index);
    if (index >= count - 2) playback.stage([0, 1]);
  };
  const ready = (stepping: boolean, presents = 1) => {
    const at = stepping ? following(index) : index;
    const next = following(at);
    const prepared = playback.prepared(at, next === 0 ? null : next, true);
    // As `Viewport.tsx` does: the gap after the playhead's is sent ahead over the presents left before its step.
    if (prepared && !stepping) {
      const after = following(next);
      playback.prepared(next, after === 0 ? null : after, true, presents);
    }
    return prepared;
  };
  /** A composed frame's texels, every float its frame number, so what reaches the card can be told apart. */
  const filled = (job: { frame: number; into: Float32Array | null }) => (job.into ?? new Float32Array(sites * 4)).fill(job.frame);
  let tick: FrameRequestCallback | undefined;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  Object.assign(window, { requestAnimationFrame: (callback: FrameRequestCallback) => ((tick = callback), 1), cancelAnimationFrame: () => undefined });
  let advanced = 0;
  driveFrames((steps) => ((index = (index + steps) % count), (advanced += steps), steps), () => 30, () => undefined, between, () => false, { ready });
  const atRest = options.fromLast ? [count - 4, count - 3, count - 2, count - 1] : [0];
  for (const frame of atRest) {
    texels.prepare([frame]);
    for (let job = jobs.shift(); job; job = jobs.shift()) texels.composed(job.frame, job.version, filled(job), new Float32Array(6));
    now += present;
    playback.draw((index = frame));
  }
  for (let made = 0; made < options.presents; made += 1) {
    const next = now + present;
    // The worker's replies, each as it is done, ahead of the present they come before.
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      if (job.done > next) {
        jobs.unshift(job);
        break;
      }
      now = job.done;
      texels.composed(job.frame, job.version, filled(job), new Float32Array(6));
    }
    now = next;
    tick!(now);
  }
  return { advanced, bound, rate: advanced / ((options.presents * present) / 1000), positions, fresh };
}

describe("a looping run composed in a worker, played from memory", () => {
  afterEach(() => vi.restoreAllMocks());

  // Until 2026-10-22 the gap under the playhead and the next one each took the other's last texture: at the seam, frame
  // 63 on screen and 0, 1 and 2 wanted next, every present bound a frame and the playhead never moved again. A worker
  // slower than the rate asked made it there from any pass round the loop, and a playhead started on the last frame made it there at once.
  it("goes round the seam from a playhead started on the last frame, binding each frame about once", () => {
    const { advanced, bound } = play({ sites: 22_464, count: 64, present: 16.7, composeMs: 1, presents: 600, fromLast: true });
    expect(advanced).toBeGreaterThan(250);
    expect(bound).toBeLessThan(advanced + 8);
  });

  for (const [present, composeMs] of [[16.7, 45], [36, 45], [56, 100]] as const) {
    it(`goes round the seam with a worker slower than the rate asked: a present every ${present} ms, a frame every ${composeMs}`, () => {
      const { advanced, bound, rate } = play({ sites: 1_107_392, count: 64, present, composeMs, presents: 600 });
      expect(advanced).toBeGreaterThan(128);
      expect(rate).toBeGreaterThan(0.9 * Math.min(30, 1000 / present, 1000 / composeMs));
      expect(bound).toBeLessThan(advanced + 8);
    });
  }

  it("plays at the rate asked where the worker keeps up", () => {
    expect(play({ sites: 22_464, count: 64, present: 16.7, composeMs: 1, presents: 600 }).rate).toBeGreaterThan(29);
    expect(play({ sites: 1_107_392, count: 64, present: 16.7, composeMs: 30, presents: 600 }).rate).toBeGreaterThan(29);
  });
});

describe("a large composed frame reaches the card a slice a present", () => {
  afterEach(() => vi.restoreAllMocks());

  /** A card: each texture's rows as the slices left them, and the presents that sent a slice. */
  const card = () => {
    const rows = new Map<DataTexture, Float32Array>();
    const presents: number[] = [];
    const send: RowSender = (texture, first, count) => {
      const { data, width } = texture.image as { data: Float32Array; width: number };
      const copy = rows.get(texture)?.length === data.length ? rows.get(texture)! : new Float32Array(data.length).fill(-1);
      copy.set(data.subarray(first * width * 4, (first + count) * width * 4), first * width * 4);
      rows.set(texture, copy);
      presents.push(performance.now());
      return true;
    };
    return { rows, presents, send };
  };

  for (const present of [16.7, 36]) {
    it(`sends at most one slice a present, swaps in only frames sent whole, and keeps the rate: a present every ${present} ms`, () => {
      const { rows, presents, send } = card();
      const { advanced, bound, rate, positions } = play({ sites: 1_107_392, count: 64, present, composeMs: 30, presents: 900, send });
      expect(new Set(presents).size).toBe(presents.length);
      expect(advanced).toBeGreaterThan(64);
      expect(bound).toBeLessThan(advanced + 8);
      // A frame lands within its gap where the gap's presents can carry it at `SLICE_BYTES` each: the rate asked at
      // sixty presents a second. Where they cannot, it takes as many presents as it has slices, and the clock holds
      // the pose meanwhile rather than skipping.
      const [width, height] = shapeOf(1_107_392);
      const slices = Math.ceil(height / Math.floor(SLICE_BYTES / (width * 16)));
      const perFrame = Math.max(slices, Math.ceil(1000 / 30 / present));
      expect(rate).toBeGreaterThan(0.9 * Math.min(30, 1000 / (perFrame * present)));
      // Every slot swapped in holds on the card what its buffer holds, all of it: no slice was missed.
      let swapped = 0;
      for (const texture of positions.textures) {
        const onCard = rows.get(texture as DataTexture);
        if (!onCard) continue;
        swapped += 1;
        const held = (texture.image as { data: Float32Array }).data;
        let differ = onCard.length === held.length ? 0 : 1;
        for (let at = 0; at < held.length && !differ; at += 1) if (onCard[at] !== held[at]) differ += 1;
        expect(differ).toBe(0);
      }
      expect(swapped).toBeGreaterThan(0);
    }, 30_000);
  }

  // 2026-10-23: at M2's limit of three frames off the card, the buffer each swap let go was refused while two frames
  // were being composed, and the next was composed into a new one: 298 of about 300 frames here, 28 MB each made and
  // collected; 12 now, while the window first fills.
  it("composes each frame into a buffer a texture let go, not a new one, at M2's limit", () => {
    const { fresh, advanced } = play({ sites: 1_107_392, count: 64, present: 16.7, composeMs: 12, presents: 600, send: card().send, packed: true });
    expect(advanced).toBeGreaterThan(200);
    expect(fresh).toBeLessThanOrEqual(16);
  });

  // A run stopped part way through a frame's slices: the stream lent the frame once, nobody sent the rest, and the pose at rest was never drawn.
  it("sends the rest of a frame at once where it is drawn before its last slice", () => {
    const sites = 65_536;
    const { presents, send } = card();
    const positions = positionsFor(sites, send);
    const stream = { exact: () => true, ready: () => true, take: () => ({ data: new Float32Array(sites * 4), boxes: new Float32Array(6) }), recycle: () => undefined } as unknown as FrameStream;
    let present = 0;
    const staging = stagingFor(positions, stream, (frame) => frame, () => -1, () => present);
    staging.trickle([5], 4);
    expect(staging.whole(5)).toBe(false);
    expect(staging.finish(5)).toBe(false);
    present += 1;
    expect(staging.finish(6)).toBe(false);
    expect(staging.finish(5)).toBe(true);
    expect(staging.whole(5)).toBe(true);
    expect(presents.length).toBeGreaterThan(1);
  });
});
