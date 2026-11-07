import { expect, it } from "vitest";
import { toCamera, rotate, frustum } from "../src/viewer/pivot";
import { visibleCenter, pickPoint } from "../src/viewer/pick";
import type { Vec3, PointSet } from "../src/types";
import type { Viewer } from "../src/viewer/gl/viewer";

const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) } as HTMLCanvasElement;
const points: Vec3[] = Array.from({ length: 513 }, (_, i) => [Math.sin(i * 1.37) * 50, Math.cos(i * 2.91) * 40, Math.sin(i * 0.71) * 100]);
const borrowed: PointSet = { forEach(visit) { const scratch: Vec3 = [0, 0, 0]; for (const p of points) { scratch[0] = p[0]; scratch[1] = p[1]; scratch[2] = p[2]; visit(scratch); } } };
const original = (view: number[], p: Vec3) => rotate(view.slice(4), [p[0] + view[0], p[1] + view[1], p[2] + view[2]]);

for (const ortho of [true, false]) it(`preserves the pivot exactly with borrowed points (${ortho ? 'ortho' : 'perspective'})`, () => {
  for (let step = 0; step < 30; step++) {
    const half = step * .17, length = Math.hypot(1, 2, 3);
    const view = [step * 3, step * -2, 17, -100 + step * 3, ...[1, 2, 3].map(x => x / length * Math.sin(half)), Math.cos(half)];
    const viewer = { getView: () => view, CAMERA_Z: 150, camera: { ortho, standoff: 150 - view[3], fov: 20 } } as Viewer;
    const { halfWidth, halfHeight } = frustum(viewer, 800 / 600, view[3]);
    const depth = viewer.camera.standoff;
    const visible = points.filter(p => {
      const c = original(view, p), scale = ortho ? 1 : depth / (depth - c[2]);
      return scale > 0 && Math.abs(c[0] * scale) <= halfWidth && Math.abs(c[1] * scale) <= halfHeight;
    });
    const selected = visible.length ? visible : points;
    const sums: Vec3 = [0, 0, 0];
    for (const p of selected) for (let axis = 0; axis < 3; axis++) sums[axis] += p[axis];
    expect(visibleCenter(viewer, canvas, borrowed)).toEqual(sums.map(v => v / selected.length));
    let expected: Vec3 | null = null, score = (26 * 2 * halfHeight / 600) ** 2, front = -Infinity;
    for (const p of points) {
      const c = original(view, p), scale = ortho ? 1 : depth / (depth - c[2]);
      if (!(scale > 0)) continue;
      const dx = c[0] * scale, dy = c[1] * scale;
      const next = dx * dx + dy * dy;
      if (next > score || (next === score && c[2] <= front)) continue;
      expected = [...p]; score = next; front = c[2];
    }
    expect(pickPoint(viewer, canvas, 400, 300, borrowed)).toEqual(expected);
    const scratch: Vec3 = [0, 0, 0];
    for (const p of points) {
      expect(toCamera(view, p, scratch)).toBe(scratch);
      expect(scratch).toEqual(original(view, p));
    }
  }
});
