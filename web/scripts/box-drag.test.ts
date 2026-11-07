/**
 * Dragging the lattice box: a drag on the screen moves the box along whatever
 * lattice direction lies across the screen at that moment, by the distance the
 * pointer covered (`viewer/controls.ts` lifts the pixels into the world,
 * `viewer/box-slide.ts` turns that into the box's offset).
 */
import { describe, expect, it } from "vitest";
import { draggedOffset } from "../src/viewer/box-slide";
import { rotate } from "../src/viewer/pivot";
import type { Mat3, Vec3 } from "../src/types";

const inverse: Mat3 = [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]];
/** The world displacement of a drag of `dx`, `dy` pixels, as `controls.ts` reads it. */
const dragged = (quaternion: number[], dx: number, dy: number, perPixel: number): Vec3 =>
  rotate(quaternion, [dx * perPixel, -dy * perPixel, 0], true);

describe("dragging the lattice box", () => {
  it("moves the box along a when a points across the screen", () => {
    const facing = [0, 0, 0, 1];
    const offset = draggedOffset([0, 0, 0], inverse, dragged(facing, 20, 0, 0.1), false);
    offset.forEach((value, axis) => expect(value).toBeCloseTo([0.2, 0, 0][axis]));
  });

  it("follows the camera: turned a quarter about b, a drag right moves the box along the axis now across the screen", () => {
    const turned = [0, Math.SQRT1_2, 0, Math.SQRT1_2];
    const world = dragged(turned, 20, 0, 0.1);
    const across = rotate(turned, [1, 0, 0], true);
    const offset = draggedOffset([0, 0, 0], inverse, world, false);
    offset.forEach((value, axis) => expect(value).toBeCloseTo(across[axis] * 0.2));
  });

  it("drags up the screen as up, past half a cell without a jump", () => {
    // Wrapped into −½..½ the box threw itself a cell back under the hand at 0.5.
    const steps = [0, -2, -4, -6, -8, -10].map((dy) => draggedOffset([0, 0.45, 0], inverse, dragged([0, 0, 0, 1], 0, dy, 0.1), false)[1]);
    steps.forEach((value, index) => expect(value).toBeCloseTo(0.45 + 0.02 * index));
  });

  it("snaps to a hundredth of a cell with Shift", () => {
    const offset = draggedOffset([0, 0, 0], inverse, dragged([0, 0, 0, 1], 12.34, 0, 0.1), true);
    expect(offset[0]).toBe(0.12);
  });
});
