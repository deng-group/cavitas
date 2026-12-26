import { expect, it } from "vitest";
import { radiusOrder, rowsByRadius } from "../src/viewer/gl/radius-order";

it("keeps double radii distinct and scene order inside each descending radius", () => {
  const order = radiusOrder(), rows = [1, 2, 1 + 1e-10, 2, 1, 0, 2];
  rows.forEach((radius) => order.add(radius));
  const result = order.finish();
  expect([...result.radii]).toEqual([0, 1, 1 + 1e-10, 2]);
  expect([...result.upTo]).toEqual([1, 3, 4, 7]);
  expect([...rowsByRadius(result, (take) => rows.forEach(take))]).toEqual([1, 3, 6, 2, 0, 4, 5]);
});

it("handles an empty draw group", () => {
  const result = radiusOrder().finish();
  expect(result.radii.length + result.upTo.length + rowsByRadius(result, () => {}).length).toBe(0);
});
