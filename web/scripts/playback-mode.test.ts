import { describe, expect, it } from "vitest";
import { advancePlayback, nextPlaybackFrame, startPlayback } from "../src/state/playback-mode";

describe("playback modes", () => {
  it("plays once by default, lands on the final frame, and stops", () => {
    expect(advancePlayback(7, 1, "once", 9, 1)).toEqual({
      index: 8,
      direction: 1,
      playing: false,
    });
    expect(startPlayback(8, 1, "once", 9)).toEqual({
      index: 0,
      direction: 1,
      playing: true,
    });
  });

  it("loops from the last frame to the first", () => {
    expect(advancePlayback(8, 1, "loop", 9, 1)).toEqual({
      index: 0,
      direction: 1,
      playing: true,
    });
    expect(nextPlaybackFrame(8, 1, "loop", 9)).toBe(0);
  });

  it("reverses at both ends without leaving or repeating the sequence", () => {
    expect(advancePlayback(7, 1, "ping-pong", 9, 2)).toEqual({
      index: 7,
      direction: -1,
      playing: true,
    });
    expect(advancePlayback(1, -1, "ping-pong", 9, 2)).toEqual({
      index: 1,
      direction: 1,
      playing: true,
    });
    expect(nextPlaybackFrame(8, -1, "ping-pong", 9)).toBe(7);
    expect(nextPlaybackFrame(0, 1, "ping-pong", 9)).toBe(1);
  });

});
