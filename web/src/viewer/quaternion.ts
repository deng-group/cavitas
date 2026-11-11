/** Quaternion helpers the camera turns by, in 3Dmol's `[x, y, z, w]` order; free of the renderer so the small embed (`web/src/embed`) turns by the same trackball. */
import type { Vec3 } from "../types";

/** Rotate `v` by the unit quaternion `q`, or by its inverse. */
export function rotate(q: readonly number[], v: Vec3, inverse = false): Vec3 {
  const [x, y, z] = [q[0], q[1], q[2]].map((part) => (inverse ? -part : part));
  const w = q[3];
  // t = 2 * (q_vec x v), then v' = v + w * t + q_vec x t.
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

/** The Hamilton product `a * b`, in 3Dmol's `[x, y, z, w]` order. */
export function multiply(a: readonly number[], b: readonly number[]): number[] {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/**
 * The rotation 3Dmol's trackball reaches after a drag across the canvas.
 *
 * `dx` and `dy` are the drag measured from where it started, as fractions of
 * the canvas, and `start` is the rotation the scene carried when it began. The
 * turn is an angle of `2*pi*r` about the in-plane axis perpendicular to the
 * drag, which is 3Dmol's own formula written out: dragging half the width of
 * the canvas turns the structure halfway round, whichever way it was facing.
 *
 * It is reproduced here rather than delegated so that one `setView` can carry
 * the rotation and the pivot correction together. Handing the move to 3Dmol and
 * fixing it up afterwards drew the frame twice, once wrong and once right.
 */
export function trackball(start: readonly number[], dx: number, dy: number): number[] {
  const r = Math.hypot(dx, dy);
  if (r === 0) return [start[0], start[1], start[2], start[3]];
  const scale = Math.sin(r * Math.PI) / r;
  return multiply([scale * dy, scale * dx, 0, Math.cos(r * Math.PI)], start);
}
