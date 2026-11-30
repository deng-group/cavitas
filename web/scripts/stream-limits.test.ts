import { describe, expect, it } from "vitest";
import { HOLD_FLOOR, holdCeiling } from "../src/state/stream-limits";

const MiB = 1024 * 1024;

describe("the stream's hold ceiling", () => {
  it("is a sixteenth of the device's memory, between the floor and 1 GiB", () => {
    expect(holdCeiling(8)).toBe(512 * MiB);
    expect(holdCeiling()).toBe(512 * MiB);
    expect(holdCeiling(2)).toBe(HOLD_FLOOR);
    expect(holdCeiling(4)).toBe(256 * MiB);
    expect(holdCeiling(32)).toBe(1024 * MiB);
  });

  it("holds M2's whole loop, counted at about 730 MB, from 16 GB", () => {
    expect(holdCeiling(16)).toBeGreaterThan(730 * 1e6);
    expect(holdCeiling(8)).toBeLessThan(730 * 1e6);
  });
});
