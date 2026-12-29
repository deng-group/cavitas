/** Clearance on the grid of a cell, a small block at a time: inside a block of radius R an atom can set it only if its surface is at most 2 R farther from the middle than the nearest. The same as `cavitas/cavity/engine/fields.py`. */
import type { Crystal } from "./crystal";

const BLOCK = 6;
export const gridShape = (cell: ArrayLike<number>, spacing: number): [number, number, number] => [0, 3, 6].map((r) => Math.ceil(Math.hypot(cell[r]!, cell[r + 1]!, cell[r + 2]!) / spacing)) as [number, number, number];

/** Clearance at the middle of every grid cell, row-major. `out` is filled when it is long enough. */
export function gridClearance(crystal: Crystal, shape: readonly [number, number, number], out = new Float32Array(shape[0] * shape[1] * shape[2])): Float32Array {
  const [nx, ny, nz] = shape, c = crystal.cell, near: number[] = [];
  const ax = [c[0]! / nx, c[1]! / nx, c[2]! / nx], by = [c[3]! / ny, c[4]! / ny, c[5]! / ny], gz = [c[6]! / nz, c[7]! / nz, c[8]! / nz];
  for (let i0 = 0; i0 < nx; i0 += BLOCK) for (let j0 = 0; j0 < ny; j0 += BLOCK) for (let k0 = 0; k0 < nz; k0 += BLOCK) {
    const i1 = Math.min(nx, i0 + BLOCK), j1 = Math.min(ny, j0 + BLOCK), k1 = Math.min(nz, k0 + BLOCK), mi = (i0 + i1) / 2, mj = (j0 + j1) / 2, mk = (k0 + k1) / 2;
    const mx = mi * ax[0]! + mj * by[0]! + mk * gz[0]!, my = mi * ax[1]! + mj * by[1]! + mk * gz[1]!, mz = mi * ax[2]! + mj * by[2]! + mk * gz[2]!;
    let radius = 0;
    for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const u = (i1 - i0) / 2, v = s * (j1 - j0) / 2, w = t * (k1 - k0) / 2;
      radius = Math.max(radius, Math.hypot(u * ax[0]! + v * by[0]! + w * gz[0]!, u * ax[1]! + v * by[1]! + w * gz[1]!, u * ax[2]! + v * by[2]! + w * gz[2]!));
    }
    const reach = crystal.nearest(mx, my, mz) + 2 * radius + 1e-9;
    near.length = 0;
    crystal.sweep(mx, my, mz, (from, to, _a, _b, _c, sx, sy, sz) => {
      const { items, x, y, z, r } = crystal;
      for (let at = from; at < to; at++) {
        const i = items[at]!, dx = x[i]! + sx - mx, dy = y[i]! + sy - my, dz = z[i]! + sz - mz, far = reach + r[i]!;
        if (far > 0 && dx * dx + dy * dy + dz * dz <= far * far) near.push(dx, dy, dz, r[i]!);
      }
    }, (seen) => seen >= reach + crystal.largest);
    for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) {
      const u = i + 0.5 - mi, v = j + 0.5 - mj;
      for (let k = k0; k < k1; k++) {
        const w = k + 0.5 - mk, x = u * ax[0]! + v * by[0]! + w * gz[0]!, y = u * ax[1]! + v * by[1]! + w * gz[1]!, z = u * ax[2]! + v * by[2]! + w * gz[2]!;
        let clear = Infinity;
        for (let n = 0; n < near.length; n += 4) {
          const dx = near[n]! - x, dy = near[n + 1]! - y, dz = near[n + 2]! - z, r = near[n + 3]!, square = dx * dx + dy * dy + dz * dz, bar = clear + r;
          if (bar <= 0 || square < bar * bar) clear = Math.min(clear, Math.sqrt(square) - r);
        }
        out[(i * ny + j) * nz + k] = clear;
      }
    }
  }
  return out;
}
