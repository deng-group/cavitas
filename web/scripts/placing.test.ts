import { describe, expect, it } from "vitest";
import { paneFrames, placeOnPlayhead, type PaneEntry } from "../src/shell/protocol";
import { readClock, readMotion, type Clock } from "../src/shell/clock";

describe("a pane's frame for an index of the page's playhead", () => {
  it("is frame for frame when the pane gives no placing, and holds its last past it", () => {
    expect(placeOnPlayhead(undefined, 3, 1)).toEqual({ frame: 1, held: false });
    expect(placeOnPlayhead(undefined, 3, 5)).toEqual({ frame: 2, held: true });
  });

  it("is part of the way between its own two frames while the page's clock is", () => {
    expect(placeOnPlayhead(undefined, 3, 1.25)).toEqual({ from: 1, to: 2, phase: 0.25 });
    expect(placeOnPlayhead(undefined, 3, 2.5)).toEqual({ frame: 2, held: true });
  });

  it("lands on a frame where one stands, and between two where none does", () => {
    const at = [0, 5, 10];
    expect(placeOnPlayhead(at, 3, 5)).toEqual({ frame: 1, held: false });
    expect(placeOnPlayhead(at, 3, 2)).toEqual({ from: 0, to: 1, phase: 0.4 });
    expect(placeOnPlayhead(at, 3, 7.5)).toEqual({ from: 1, to: 2, phase: 0.5 });
  });

  it("holds its first before it and its last after it", () => {
    expect(placeOnPlayhead([2, 4], 2, 0)).toEqual({ frame: 0, held: false });
    expect(placeOnPlayhead([2, 4], 2, 4)).toEqual({ frame: 1, held: false });
    expect(placeOnPlayhead([2, 4], 2, 6)).toEqual({ frame: 1, held: true });
  });

  it("ignores a placing that does not name every frame", () => {
    expect(placeOnPlayhead([0, 5], 3, 1)).toEqual({ frame: 1, held: false });
  });

  it("reaches as far along the playhead as its last frame stands", () => {
    const pane = {
      scene: { frames: { count: 3, labels: ["00", "01", "02"] } },
      selection: { items: [{ formula: "C2O4" }, { formula: "C2O4" }, { formula: "C2O4" }] },
      at: [0, 5, 10],
    } as unknown as PaneEntry;
    const run = paneFrames(pane);
    expect(run.count).toBe(3);
    expect(run.span).toBe(11);
    expect(run.formulas).toEqual(["C2O4", "C2O4", "C2O4"]);
  });
});

describe("the page's clock, read at a time", () => {
  const clock: Clock = { since: 1000, index: 2, phase: 0.5, direction: 1, mode: "loop", count: 4, fps: 10 };

  it("is where it was set, and moves on at its rate", () => {
    expect(readClock(clock, 1000)).toEqual({ index: 2, direction: 1, playing: true, next: 3, phase: 0.5 });
    const later = readClock(clock, 1025);
    expect(later.index).toBe(2);
    expect(later.phase).toBeCloseTo(0.75);
  });

  it("comes round at the end of a loop, and stops at the end of once", () => {
    expect(readClock(clock, 1100)).toMatchObject({ index: 3, next: 0 });
    expect(readClock(clock, 1200)).toMatchObject({ index: 0, next: 1 });
    expect(readClock({ ...clock, mode: "once" }, 1200)).toEqual({ index: 3, direction: 1, playing: false, next: null, phase: 0 });
  });

  it("turns at the ends of a ping-pong", () => {
    expect(readClock({ ...clock, mode: "ping-pong" }, 1200)).toMatchObject({ index: 2, direction: -1, next: 1 });
  });
});

describe("the page's motion, read at a time", () => {
  it("stands still where it was put, between two frames too", () => {
    expect(readMotion({ kind: "still", at: 2.4 }, 5000)).toEqual({ at: 2.4, play: null, settled: true });
  });

  it("eases from one place to another in the time it was given, and lands exactly", () => {
    const step = { kind: "ease" as const, from: 1, to: 2, since: 1000, duration: 200 };
    expect(readMotion(step, 1000)).toMatchObject({ at: 1, settled: false });
    expect(readMotion(step, 1100).at).toBeCloseTo(1.5);
    expect(readMotion(step, 1050).at).toBeCloseTo(1 + 0.15625);
    expect(readMotion(step, 1300)).toEqual({ at: 2, play: null, settled: true });
    expect(readMotion({ ...step, from: 2.6, to: 2 }, 1300).at).toBe(2);
  });

  it("while playing, is the clock and where the clock stands between its frames", () => {
    const clock: Clock = { since: 1000, index: 2, phase: 0.5, direction: 1, mode: "loop", count: 4, fps: 10 };
    const place = readMotion({ kind: "play", clock }, 1025);
    expect(place.play).toEqual(readClock(clock, 1025));
    expect(place.at).toBeCloseTo(2.75);
    expect(place.settled).toBe(false);
    expect(readMotion({ kind: "play", clock }, 1100).at).toBe(3);
    expect(readMotion({ kind: "play", clock: { ...clock, mode: "once" } }, 1200)).toMatchObject({ at: 3, settled: true });
  });
});
