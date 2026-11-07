/**
 * The properties plot's curve: through every frame, never over a monotone run,
 * on the tangents it is given, and broken where a frame has no value.
 */
import { describe, expect, it } from "vitest";
import { fit } from "../src/lib/spline";

const xs = [0, 1, 2, 3, 4, 5];

describe("the curve through a sequence's values", () => {
  it("passes through every value it was given", () => {
    const ys = [0, 0.4, 1.1, 0.9, 0.2, 0];
    const curve = fit(xs, ys);
    xs.forEach((x, index) => expect(curve.at(x)).toBeCloseTo(ys[index], 12));
  });

  it("stays between neighbouring values, so no barrier or dip is invented", () => {
    const ys = [0, 0.01, 1, 1.01, 1.02, 3];
    const curve = fit(xs, ys);
    for (let k = 0; k < xs.length - 1; k += 1) {
      for (let step = 1; step < 20; step += 1) {
        const value = curve.at(xs[k] + step / 20)!;
        expect(value).toBeGreaterThanOrEqual(Math.min(ys[k], ys[k + 1]) - 1e-12);
        expect(value).toBeLessThanOrEqual(Math.max(ys[k], ys[k + 1]) + 1e-12);
      }
    }
    const peaked = fit(xs, [0, 0.5, 1, 0.5, 0, 0]);
    for (let step = 1; step < 20; step += 1) expect(peaked.at(2 + step / 20)!).toBeLessThanOrEqual(1 + 1e-12);
  });

  it("takes given slopes as its tangents", () => {
    const curve = fit([0, 1], [0, 0], [1, -1]);
    const h = 1e-6;
    expect((curve.at(h)! - curve.at(0)!) / h).toBeCloseTo(1, 4);
    expect((curve.at(1)! - curve.at(1 - h)!) / h).toBeCloseTo(-1, 4);
    expect(curve.at(0.5)!).toBeGreaterThan(0);
  });

  it("stops at a frame with no value and starts again after it", () => {
    const curve = fit(xs, [0, 1, null, 2, 3, 4]);
    expect(curve.at(1.5)).toBeNull();
    expect(curve.at(0.5)).not.toBeNull();
    expect(curve.at(3.5)).not.toBeNull();
    const path = curve.path((x) => x, (y) => y);
    expect(path.match(/M/g)?.length).toBe(2);
  });

  it("draws straight lines when not smooth, and a Bézier per piece when smooth", () => {
    const curve = fit([0, 1, 2], [0, 1, 0]);
    expect(curve.path((x) => x, (y) => y, false)).toBe("M0,0L1,1L2,0");
    expect(curve.path((x) => x, (y) => y).match(/C/g)?.length).toBe(2);
    expect(curve.at(0.5, false)).toBeCloseTo(0.5, 12);
  });
});
