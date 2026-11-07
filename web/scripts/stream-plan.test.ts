import { describe, expect, it } from "vitest";
import { chunksWanted, remoteness, runsOf } from "../src/state/stream-plan";
import { mayMove, mayResume } from "../src/state/playback-buffer";
import type { FrameStream } from "../src/state/stream-types";

/** A run of `count` frames in chunks of `span`, exact over `exactFrames`. */
const streamOf = (count: number, span: number, exactFrames: (frame: number) => boolean) =>
  ({ count, span, exact: exactFrames }) as unknown as FrameStream;

describe("what a fetched sequence asks for and gives up", () => {
  it("asks for the chunk under the playhead, the curve's, then the ones ahead in the direction of play", () => {
    expect(chunksWanted({ frame: 130, way: 1, count: 1000 }, 64, 2)).toEqual([2, 3, 4]);
    expect(chunksWanted({ frame: 128, way: 1, count: 1000 }, 64, 1)).toEqual([2, 1, 3]);
    expect(chunksWanted({ frame: 130, way: -1, count: 1000 }, 64, 2)).toEqual([2, 1, 0]);
  });

  it("gives up what lies behind before anything ahead, farthest first", () => {
    const aim = { frame: 500, way: 1, count: 1000 };
    const behindNear = remoteness(400, 463, aim);
    const behindFar = remoteness(0, 63, aim);
    const aheadNear = remoteness(512, 575, aim);
    const aheadFar = remoteness(900, 963, aim);
    expect(remoteness(448, 511, aim)).toBe(0);
    expect(behindFar).toBeGreaterThan(behindNear);
    expect(behindNear).toBeGreaterThan(aheadFar);
    expect(aheadFar).toBeGreaterThan(aheadNear);
  });

  it("in a loop, asks for the run's first chunks ahead of its last, and never one twice", () => {
    expect(chunksWanted({ frame: 60, way: 1, count: 64, loop: true }, 8, 2)).toEqual([7, 0, 1]);
    expect(chunksWanted({ frame: 60, way: 1, count: 64 }, 8, 2)).toEqual([7]);
    expect(chunksWanted({ frame: 60, way: 1, count: 64, loop: true }, 8, 8)).toEqual([7, 0, 1, 2, 3, 4, 5, 6]);
  });

  it("in a loop, gives up what was just played first, and keeps the run's first frames near its end", () => {
    const aim = { frame: 60, way: 1, count: 64, loop: true };
    expect(remoteness(56, 63, aim)).toBe(0);
    expect(remoteness(0, 7, aim)).toBeLessThan(remoteness(8, 15, aim));
    expect(remoteness(48, 55, aim)).toBeGreaterThan(remoteness(40, 47, aim));
    expect(remoteness(48, 55, aim)).toBeGreaterThan(remoteness(0, 7, aim));
  });

  it("runs of exact frames join chunks and single frames that meet", () => {
    expect(runsOf([[192, 255], [64, 127], [128, 191], [448, 457], [458, 458], [500, 500]])).toEqual([[64, 255], [448, 458], [500, 500]]);
  });
});

describe("when playing waits for its frames", () => {
  it("moves on only when the frame, the next and the curve's either side have arrived", () => {
    const upTo = (last: number) => streamOf(1000, 64, (frame) => frame <= last);
    expect(mayMove(upTo(102), 100, 101)).toBe(true);
    expect(mayMove(upTo(101), 100, 101)).toBe(false);
    expect(mayMove(upTo(5), 999, 0)).toBe(false);
  });

  it("resumes on a second ahead, or the rest of the chunk the next frame lies in where that is fewer frames", () => {
    expect(mayResume(streamOf(1000, 64, (frame) => frame <= 112), 100, 1, 12)).toBe(true);
    expect(mayResume(streamOf(1000, 64, (frame) => frame <= 111), 100, 1, 12)).toBe(false);
    expect(mayResume(streamOf(1000, 8, (frame) => frame <= 7), 2, 1, 12)).toBe(true);
    expect(mayResume(streamOf(1000, 8, (frame) => frame <= 6), 2, 1, 12)).toBe(false);
    expect(mayResume(streamOf(1000, 8, (frame) => frame <= 15), 7, 1, 12)).toBe(true);
    expect(mayResume(streamOf(1000, 8, (frame) => frame <= 14), 7, 1, 12)).toBe(false);
  });
});
