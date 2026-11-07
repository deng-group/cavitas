import { expect, it } from "vitest";
import { PASSES, passMilliseconds } from "../src/viewer/gpu/pass-timing";

function stamps(detail: boolean): BigUint64Array {
  const data = new BigUint64Array(2 * PASSES.length);
  const set = (name: (typeof PASSES)[number], a: bigint, b: bigint) => data.set([a, b], 2 * PASSES.indexOf(name));
  set("points", 1000n, 9000n); set("drawn", 10000n, 15000n);
  if (detail) {
    set("points-classify", 2000n, 3000n); set("points-splat", 4000n, 6000n);
    set("points-sticks", 7000n, 0n); // its end is the overall points endpoint
  }
  return data;
}

it("keeps unprofiled top-level intervals unchanged", () => {
  expect(passMilliseconds(stamps(false), ["points", "drawn"])).toEqual({ points: 0.008, drawn: 0.005 });
  expect(passMilliseconds(stamps(true), ["drawn"])).toEqual({ drawn: 0.005 });
});

it("partitions the diagnostic interval without adding overlapping times to the total", () => {
  const result = passMilliseconds(stamps(true), ["points", "drawn"]);
  expect(result.points).toBe(0.008); expect(result.drawn).toBe(0.005);
  expect(result["points-clear"]).toBe(0.001); expect(result["points-classify"]).toBe(0.001);
  expect(result["points-splat"]).toBe(0.002); expect(result["points-sticks"]).toBe(0.002);
  expect(result["points-boundaries"]).toBeCloseTo(0.002, 12);
});
