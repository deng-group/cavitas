import { afterEach, describe, expect, it, vi } from "vitest";
import { driveFrames } from "../src/viewer/playback";

describe("the playback clock", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes the in-between position on a frame-boundary tick", () => {
    let tick: FrameRequestCallback | undefined;
    let cancelled = 0;
    vi.spyOn(performance, "now").mockReturnValue(0);
    Object.assign(window, {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        tick = callback;
        return 7;
      },
      cancelAnimationFrame: (handle: number) => {
        cancelled = handle;
      },
    });

    const advanced: number[] = [];
    const phases: number[] = [];
    const stop = driveFrames(
      (steps) => advanced.push(steps),
      () => 60,
      () => undefined,
      (phase) => phases.push(phase),
    );

    tick?.(20);
    expect(advanced).toEqual([1]);
    expect(phases).toHaveLength(1);
    expect(phases[0]).toBeCloseTo(0.2);

    stop();
    expect(cancelled).toBe(7);
  });

  it("drops missed active frames instead of slowing the sequence", () => {
    let tick: FrameRequestCallback | undefined;
    vi.spyOn(performance, "now").mockReturnValue(0);
    Object.assign(window, {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        tick = callback;
        return 9;
      },
      cancelAnimationFrame: () => undefined,
    });

    const advanced: number[] = [];
    const phases: number[] = [];
    driveFrames(
      (steps) => advanced.push(steps),
      () => 10,
      () => undefined,
      (phase) => phases.push(phase),
    );

    tick?.(350);
    expect(advanced).toEqual([3]);
    expect(phases[0]).toBeCloseTo(0.5);
  });

  it("resumes a suspended animation clock by one frame", () => {
    let tick: FrameRequestCallback | undefined;
    vi.spyOn(performance, "now").mockReturnValue(0);
    Object.assign(window, {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        tick = callback;
        return 11;
      },
      cancelAnimationFrame: () => undefined,
    });

    const advanced: number[] = [];
    driveFrames((steps) => advanced.push(steps), () => 10, () => undefined);
    tick?.(5000);
    expect(advanced).toEqual([1]);
  });
});
