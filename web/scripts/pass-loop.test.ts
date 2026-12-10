import { afterEach, describe, expect, it, vi } from "vitest";
import { cycleFor, passAt, passElapsedAt, passTimes, stillLoop, type LoopDocument } from "../src/state/pass-loop";
import { drivePasses, type PassClock } from "../src/viewer/drive-passes";

/** The landing page's band: 17 frames at 8 a second, rests of 1.2 s and 1.8 s, a 0.7 s fade, eased, three displays. */
const BAND: LoopDocument = {
  rest: [1.2, 1.8],
  fade: 0.7,
  ease: true,
  cycle: [{ showCavities: false }, { showCavities: true, cavityMode: "regions" }, { showCavities: true, cavityMode: "channels" }],
};

describe("a loop played as passes", () => {
  it("lasts its fades, rests and the frames at the rate asked", () => {
    const times = passTimes(BAND, 17, 8);
    expect(times).toMatchObject({ in: 700, rest: 1200, glide: 2000, hold: 1800, out: 700 });
    expect(times.total).toBe(6400);
  });

  it("fades in on the first frame, rests, glides, holds the last frame and fades out", () => {
    expect(passAt(BAND, 17, 8, 0)).toEqual({ stage: "in", position: 0, fade: 0 });
    expect(passAt(BAND, 17, 8, 350)).toEqual({ stage: "in", position: 0, fade: 0.5 });
    expect(passAt(BAND, 17, 8, 1000)).toEqual({ stage: "rest", position: 0, fade: 1 });
    expect(passAt(BAND, 17, 8, 1900 + 1000)).toMatchObject({ stage: "glide", position: 8, fade: 1 });
    expect(passAt(BAND, 17, 8, 3900 + 900)).toEqual({ stage: "hold", position: 16, fade: 1 });
    expect(passAt(BAND, 17, 8, 5700 + 350)).toEqual({ stage: "out", position: 16, fade: 0.5 });
  });

  it("glides with a velocity that is continuous and zero at both ends when eased", () => {
    const at = (ms: number) => passAt(BAND, 17, 8, 1900 + ms).position;
    const speed = (ms: number) => (at(ms + 0.5) - at(ms - 0.5)) / 1;
    expect(speed(0.5)).toBeLessThan(0.001);
    expect(speed(1999.5)).toBeLessThan(0.001);
    // The middle is the fastest, one and a half times the constant rate (16 frames over 2000 ms).
    expect(speed(1000)).toBeCloseTo(1.5 * 16 / 2000, 5);
    let previous = speed(1);
    for (let ms = 2; ms < 2000; ms += 1) {
      const now = speed(ms);
      expect(Math.abs(now - previous)).toBeLessThan(0.0001);
      previous = now;
    }
  });

  it("crosses the frames at the constant rate when not eased", () => {
    const plain = { ...BAND, ease: false };
    expect(passAt(plain, 17, 8, 1900 + 500).position).toBeCloseTo(4);
    expect(passAt(plain, 17, 8, 1900 + 1500).position).toBeCloseTo(12);
  });

  it("finds the moment a frame stands at, for a play pressed from where the hand left the playhead", () => {
    expect(passElapsedAt(BAND, 17, 8, 0)).toBe(0);
    expect(passElapsedAt(BAND, 17, 8, 16)).toBe(3900);
    for (const frame of [1, 5, 8, 13]) {
      expect(passAt(BAND, 17, 8, passElapsedAt(BAND, 17, 8, frame)).position).toBeCloseTo(frame, 6);
    }
  });

  it("cycles its settings one a pass, in turn", () => {
    expect(cycleFor(BAND, 0)).toEqual({ showCavities: false });
    expect(cycleFor(BAND, 4)).toEqual({ showCavities: true, cavityMode: "regions" });
    expect(cycleFor({ ...BAND, cycle: [] }, 3)).toBeNull();
  });

  it("keeps its rests and its cycle and drops its fade and ease under reduced motion", () => {
    expect(stillLoop(BAND)).toEqual({ ...BAND, fade: 0, ease: false });
  });
});

describe("the pass clock", () => {
  afterEach(() => vi.restoreAllMocks());

  function clock(start: PassClock = { elapsed: 0, pass: 0 }) {
    let tick: FrameRequestCallback | undefined;
    vi.spyOn(performance, "now").mockReturnValue(0);
    Object.assign(window, {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        tick = callback;
        return 3;
      },
      cancelAnimationFrame: () => undefined,
    });
    const seen = { placed: [] as number[], phases: [] as number[], fades: [] as number[], cycled: [] as number[], kept: start };
    const stop = drivePasses({
      loop: BAND,
      count: 17,
      rate: () => 8,
      start,
      place: (index) => seen.placed.push(index),
      between: (phase) => seen.phases.push(phase),
      fade: (value) => seen.fades.push(value),
      cycle: (pass) => seen.cycled.push(pass),
      remember: (kept) => {
        seen.kept = kept;
      },
      report: () => undefined,
    });
    return { seen, stop, at: (ms: number) => tick?.(ms) };
  }

  it("fades out before the first pass's settings land, then applies them", () => {
    const { seen } = clock();
    expect(seen.fades).toEqual([0]);
    expect(seen.cycled).toEqual([0]);
  });

  it("draws the glide between whole frames and moves the playhead as it crosses them", () => {
    const { seen, at } = clock();
    for (let ms = 100; ms <= 1900 + 1000; ms += 100) at(ms);
    expect(seen.placed[0]).toBe(0);
    expect(seen.placed.at(-1)).toBe(8);
    for (let at = 1; at < seen.placed.length; at += 1) expect(seen.placed[at]).toBeGreaterThan(seen.placed[at - 1]);
    expect(seen.phases.at(-1)).toBeCloseTo(0);
    at(1900 + 1050);
    const position = passAt(BAND, 17, 8, 1900 + 1050).position;
    expect(seen.placed.at(-1)).toBe(Math.floor(position));
    expect(seen.phases.at(-1)).toBeCloseTo(position - Math.floor(position));
    expect(seen.phases.at(-1)).toBeGreaterThan(0);
  });

  it("starts the next pass with the next settings once a pass ends", () => {
    const { seen, at } = clock();
    for (let ms = 100; ms <= 6500; ms += 100) at(ms);
    expect(seen.cycled).toEqual([0, 1]);
    expect(seen.kept.pass).toBe(1);
    expect(seen.kept.elapsed).toBeCloseTo(100);
    expect(seen.fades.at(-1)).toBeCloseTo(100 / 700);
    expect(seen.placed.at(-1)).toBe(0);
  });

  it("resumes where it was paused without applying that pass's settings again", () => {
    const { seen, at } = clock({ elapsed: 2500, pass: 2 });
    expect(seen.cycled).toEqual([]);
    at(16);
    expect(seen.kept).toEqual({ elapsed: 2516, pass: 2 });
  });

  it("does not jump through a second or more the tab was away", () => {
    const { seen, at } = clock({ elapsed: 2500, pass: 0 });
    at(5000);
    expect(seen.kept.elapsed).toBe(2500);
  });
});
