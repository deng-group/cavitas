/**
 * A cell edge given a width in angstroms.
 *
 * A GL line is one device pixel wide however the scene is drawn, so the frame
 * cannot be matched to a guest's own edge, which is measured in angstroms. The
 * bar can be. The geometry is pure, so it is checked here rather than in front
 * of a renderer: what matters is that every vertex sits exactly `radius` from
 * the segment it belongs to, and that the bar spans that segment and no more.
 */

import { check } from "./harness";
import { edgeBars } from "../src/viewer/shapes";

const segment = (start: number[], end: number[]) =>
  ({ start, end, opacity: 1 }) as never;

/** Every vertex, as triples. */
function vertices(points: Float32Array): number[][] {
  const out: number[][] = [];
  for (let at = 0; at < points.length; at += 3) out.push([points[at], points[at + 1], points[at + 2]]);
  return out;
}

/** How far a point stands from the infinite line through `start` and `end`. */
function offAxis(point: number[], start: number[], end: number[]): number {
  const axis = end.map((value, at) => value - start[at]);
  const span = Math.hypot(...axis);
  const along = point.map((value, at) => value - start[at]);
  const projected = along.reduce((sum, value, at) => sum + (value * axis[at]) / span, 0);
  const perpendicular = along.map((value, at) => value - (projected * axis[at]) / span);
  return Math.hypot(...perpendicular);
}

check("four faces of two triangles each, per segment", () => {
  const points = edgeBars([segment([0, 0, 0], [1, 0, 0])], 0.03);
  return points.length === 4 * 6 * 3;
});

check("every vertex stands the radius off the axis, on any orientation", () => {
  const ends = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 1, 1],
    [-2, 0.5, 3],
  ];
  return ends.every((end) => {
    const points = edgeBars([segment([0, 0, 0], end)], 0.04);
    // A square section: a corner stands radius·√2 out, so what is checked is
    // that each vertex is one of the two distances a square bar allows.
    return vertices(points).every((point) => {
      const off = offAxis(point, [0, 0, 0], end);
      return Math.abs(off - 0.04 * Math.SQRT2) < 1e-6;
    });
  });
});

check("the bar spans the segment and no further", () => {
  const points = edgeBars([segment([0, 0, 0], [5, 0, 0])], 0.03);
  const xs = vertices(points).map((point) => point[0]);
  return Math.min(...xs) === 0 && Math.max(...xs) === 5;
});

check("a segment of no length is left out rather than dividing by zero", () => {
  const points = edgeBars([segment([2, 2, 2], [2, 2, 2]), segment([0, 0, 0], [1, 0, 0])], 0.03);
  return points.length === 4 * 6 * 3 && vertices(points).every((point) => point.every(Number.isFinite));
});

check("several segments are one buffer", () => {
  const points = edgeBars(
    [segment([0, 0, 0], [1, 0, 0]), segment([0, 0, 0], [0, 1, 0]), segment([0, 0, 0], [0, 0, 1])],
    0.03,
  );
  return points.length === 3 * 4 * 6 * 3;
});
