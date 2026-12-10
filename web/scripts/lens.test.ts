/**
 * The scene framed beside an open panel (`src/viewer/lens.ts`): the move maps the framing band onto the space left of
 * the panel, lands on the projection without touching the view, and the pointer maths reads it back exactly.
 */
import { describe, expect, it } from "vitest";
import { PerspectiveCamera, Vector3 } from "three";
import { fit, NO_LENS } from "../src/viewer/gl/camera-math";
import { lensBeside, lensBetween, setLensOf, unlensed } from "../src/viewer/lens";
import { normalisedPointer } from "../src/viewer/pivot";

const box = { left: 0, width: 1200, height: 600 };

/** Where an NDC x lands in canvas pixels. */
const pixel = (x: number) => ((x + 1) / 2) * box.width;

describe("the move beside the panel", () => {
  it("moves nothing while the panel is shut or covers the band", () => {
    expect(lensBeside(box, { from: 0, to: 1200 }, null)).toEqual(NO_LENS);
    expect(lensBeside(box, { from: 0, to: 1200 }, 0)).toEqual(NO_LENS);
    expect(lensBeside(box, { from: 0, to: 1200 }, 1200)).toEqual(NO_LENS);
  });

  it("carries the band's middle to the middle of the space left of the panel, at its size while that space is wide", () => {
    const lens = lensBeside(box, { from: 0, to: 1200 }, 800);
    expect(lens.scale).toBe(1);
    expect(pixel(lens.scale * 0 + lens.x)).toBeCloseTo(400);
  });

  it("shrinks the picture by the narrower band's narrowness where the space is narrower than it is tall", () => {
    const lens = lensBeside(box, { from: 0, to: 1200 }, 450);
    expect(lens.scale).toBeCloseTo(0.75);
    expect(pixel(lens.x)).toBeCloseTo(225);
    // A framing fitted to the canvas's height now spans the space's width: it stands whole beside the panel.
    expect(lens.scale * box.height).toBeCloseTo(450);
  });

  it("starts from the list's edge as the framing band does", () => {
    const lens = lensBeside(box, { from: 300, to: 1200 }, 900);
    expect(lens.scale).toBe(1);
    const before = (2 * 750) / box.width - 1;
    expect(pixel(before * lens.scale + lens.x)).toBeCloseTo(600);
  });

  it("glides from one move to another and lands on it", () => {
    const to = lensBeside(box, { from: 0, to: 1200 }, 450);
    expect(lensBetween(NO_LENS, to, 0)).toEqual(NO_LENS);
    expect(lensBetween(NO_LENS, to, 1)).toEqual(to);
  });

  it("lands on the projection alone: a point's place is the plain projection moved, and the view is untouched", () => {
    const plain = new PerspectiveCamera();
    const moved = new PerspectiveCamera();
    const shape = { width: 1200, height: 600, near: -20, far: 20 };
    const lens = { scale: 0.75, x: -0.4, y: 0 };
    fit(plain, -50, shape);
    fit(moved, -50, { ...shape, lens });
    for (const camera of [plain, moved]) {
      camera.position.set(0, 0, 150);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld();
    }
    const point = new Vector3(3, -2, 1);
    const a = point.clone().project(plain);
    const b = point.clone().project(moved);
    expect(b.x).toBeCloseTo(lens.scale * a.x + lens.x, 9);
    expect(b.y).toBeCloseTo(lens.scale * a.y + lens.y, 9);
    expect(b.z).toBeCloseTo(a.z, 9);
    expect(moved.position.toArray()).toEqual(plain.position.toArray());
    const back = new Vector3(b.x, b.y, b.z).applyMatrix4(moved.projectionMatrixInverse);
    const ahead = new Vector3(a.x, a.y, a.z).applyMatrix4(plain.projectionMatrixInverse);
    expect(back.distanceTo(ahead)).toBeLessThan(1e-6);
  });

  it("reads a pointer back to where the projection put it, before the move", () => {
    const canvas = { getBoundingClientRect: () => ({ left: 10, top: 20, width: 1200, height: 600 }) } as unknown as HTMLCanvasElement;
    const lens = { scale: 0.75, x: -0.4, y: 0 };
    setLensOf(canvas, lens);
    const pointer = normalisedPointer(canvas, 10 + 300, 20 + 150);
    const screen = { x: (2 * 300) / 1200 - 1, y: 1 - (2 * 150) / 600 };
    expect(pointer.x).toBeCloseTo((screen.x - lens.x) / lens.scale, 12);
    expect(pointer.y).toBeCloseTo((screen.y - lens.y) / lens.scale, 12);
    expect(unlensed(lens.scale * 0.2 + lens.x, lens.scale * -0.3 + lens.y, lens)).toEqual({ x: expect.closeTo(0.2, 12), y: expect.closeTo(-0.3, 12) });
    setLensOf(canvas, NO_LENS);
    expect(normalisedPointer(canvas, 10 + 300, 20 + 150).x).toBeCloseTo(screen.x, 12);
  });
});
