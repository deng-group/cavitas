import { Matrix4, type Matrix3 } from "three";
import type { FieldShape } from "./field-pyramid";

const lattice = new Matrix4(), clip = new Matrix4();

/** Halve only while the current voxel is provably subpixel; stop at the first level reaching a pixel. */
export function fieldLevel(sizes: readonly FieldShape[], inverseLattice: Matrix3, modelView: Matrix4,
  projection: Matrix4, width: number, height: number, low: readonly number[], high: readonly number[], finest = false): number {
  if (finest) return 0;
  let level = 0;
  while (level + 1 < sizes.length && projectedVoxel(sizes[level], inverseLattice, modelView, projection, width, height, low, high) < 1) level++;
  return level;
}

/** Upper bound on a voxel's screen diameter throughout a fractional block, in device pixels.
 * Bounds the projective derivative over the whole convex block, including perspective depth changes.
 * A block reaching the eye cannot be simplified. Offscreen corners are deliberately retained.
 */
export function projectedVoxel(size: FieldShape, inverseLattice: Matrix3, modelView: Matrix4,
  projection: Matrix4, width: number, height: number, low: readonly number[], high: readonly number[]): number {
  lattice.setFromMatrix3(inverseLattice).invert();
  clip.multiplyMatrices(projection, modelView).multiply(lattice);
  const m = clip.elements;
  let minW = Infinity, maxX = 0, maxY = 0;
  for (let bits = 0; bits < 8; bits++) {
    const x = bits & 1 ? high[0] : low[0], y = bits & 2 ? high[1] : low[1], z = bits & 4 ? high[2] : low[2];
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    if (!(w > 0)) return Infinity;
    minW = Math.min(minW, w);
    maxX = Math.max(maxX, Math.abs((m[0] * x + m[4] * y + m[8] * z + m[12]) / w));
    maxY = Math.max(maxY, Math.abs((m[1] * x + m[5] * y + m[9] * z + m[13]) / w));
  }
  let diameter = 0;
  for (let axis = 0; axis < 3; axis++) {
    const dw = Math.abs(m[4 * axis + 3]);
    const dx = width / 2 * (Math.abs(m[4 * axis]) + maxX * dw) / minW;
    const dy = height / 2 * (Math.abs(m[4 * axis + 1]) + maxY * dw) / minW;
    diameter += Math.hypot(dx, dy) / size[axis];
  }
  return Number.isFinite(diameter) ? diameter : Infinity;
}
