import { expect, it } from "vitest";
import { Matrix4, PerspectiveCamera } from "three";
import { perspectivePoints } from "../src/viewer/points/perspective-regime";
import { kernelMode } from "../src/viewer/points/kernels";

const p = new PerspectiveCamera(45, 4 / 3, 0.1, 1000).projectionMatrix.elements;
const bounds = { lower: [-1, -1, -1], upper: [1, 1, 1] };
const prove = (m: Matrix4, radius: number, box = bounds) => perspectivePoints(p, [400, 300], m.elements, box, [{ radius }], 1.25);

it("proves the nearest depth across a rotated box rather than trusting its centre", () => {
  const far = new Matrix4().makeTranslation(0, 0, -100);
  expect(prove(far, 0.1)).toBe(true);
  expect(prove(new Matrix4().makeTranslation(0, 0, -3), 0.1)).toBe(false);
  const deep = { lower: [-1, -1, -99.99], upper: [1, 1, 99.99] };
  expect(prove(far, 0.1, deep)).toBe(false);
  const turned = new Matrix4().makeRotationY(0.73); turned.setPosition(0, 0, -100);
  expect(prove(turned, 0.1, { lower: [-10, -20, -30], upper: [10, 20, 30] })).toBe(true);
  expect(prove(new Matrix4(), 0.001)).toBe(false);
});

it("rejects unsupported numbers and never enables static perspective specialization for packed frames", () => {
  const far = new Matrix4().makeTranslation(0, 0, -100);
  for (const radius of [0, -1, NaN, Infinity, 2 ** -140, 2 ** 125]) expect(prove(far, radius)).toBe(false);
  const bad = [...p]; bad[0] = 0;
  expect(perspectivePoints(bad, [400, 300], far.elements, bounds, [{ radius: 0.1 }], 1.25)).toBe(false);
  expect(kernelMode(p, false, "points", "direct", 8).constants.SPLATS_ONLY).toBe(1);
  expect(kernelMode(p, true, "points", "direct", 8).constants.SPLATS_ONLY).toBe(0);
});
