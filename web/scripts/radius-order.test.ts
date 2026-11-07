import { expect, it } from "vitest";
import { radiusOrder } from "../src/viewer/gl/radius-order";

it("keeps double radii distinct and scene order inside each descending radius", () => {
  const order = radiusOrder(7);
  [1, 2, 1 + 1e-10, 2, 1, 0, 2].forEach((radius, row) => order.add(radius, row));
  const result = order.finish();
  expect([...result.radii]).toEqual([0, 1, 1 + 1e-10, 2]);
  expect([...result.upTo]).toEqual([1, 3, 4, 7]);
  expect([...result.list]).toEqual([1, 3, 6, 2, 0, 4, 5]);
});

it("handles an empty draw group", () => {
  const result = radiusOrder(0).finish();
  expect(result.radii.length + result.upTo.length + result.list.length).toBe(0);
});
