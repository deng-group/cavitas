import type { Matrix3 } from "three";
import type { FieldShape } from "./field-pyramid";
import { OCCLUSION_STEPS, SOLID_SPREAD } from "./surface-shading";

/**
 * What a wall is shaded by, at each sample of a region field: which way the field rises there and how enclosed a wall there is, worked out once so that shading reads both in one filtered read (`spec/rendering/mark-march.md`, "One read a wall"). WebGL has it from the page, here; WebGPU from a compute pass (`gpu/shader-bake.ts`), the same to a byte or two.
 *
 * - **The slope** along an axis is half the difference of the neighbours either side, smoothed by 1, 2 and 1 quarters across the other two (S. W. Zucker and R. A. Hummel, "A three-dimensional edge operator", IEEE Transactions on Pattern Analysis and Machine Intelligence 3(3):324-331 (1981), doi:10.1109/TPAMI.1981.4767105).
 * - **The enclosure** is that of `surfaceOcclusion` (`surface-shading.ts`), five reads along the wall's normal, taken from where the wall stands beside the sample, in the endless crystal; the shader takes off what lies past the block's end or the cut (`heldEnclosure`).
 *
 * Precomputed gradients are how volumes have been lit since M. Levoy, "Display of surfaces from volume data", IEEE Computer Graphics and Applications 8(3):29-37 (1988); a surface's curvature read off the change of its gradient follows M. Hadwiger, C. Sigg, H. Scharsach, K. Bühler and M. Gross, "Real-time ray-casting and advanced shading of discrete isosurfaces", Computer Graphics Forum 24(3):303-312 (2005), doi:10.1111/j.1467-8659.2005.00855.x.
 */
export interface Walls { readonly bytes: Int8Array<ArrayBuffer>; readonly steepest: number }
const known = new WeakMap<Uint8Array, (Walls & { readonly toFrac: readonly number[]; readonly channels: boolean })[]>();

const LEVEL = 0.5;
/** What the passes below leave of a rise from 0 to 1 in one sample: twice four times four, in 255ths. */
const RISE = 32 * 255;
/** The farthest a wall is looked for from a sample, in grid spacings: a cube the surface passes through is no longer from corner to corner. */
const REACH = 1.75;

/**
 * The walls of `data`, the RGBA bytes of a field (in red) of `size` samples along the texture axes x, y, z, in the cell whose fractional coordinates are `toFrac` times the scene's; made once for each field, cell and side.
 *
 * Four signed bytes a sample, 127 being one: the rise a sample along x, y and z over `steepest`, the field's steepest (the field going from 0 to 1), and the enclosure. `channels`: the solid drawn is the one around the field's bodies, so a wall faces into them.
 */
export function fieldWalls(data: Uint8Array, size: FieldShape, toFrac: Matrix3, channels: boolean): Walls {
  let held = known.get(data);
  if (!held) known.set(data, held = []);
  const cell = toFrac.elements;
  for (const walls of held) if (walls.channels === channels && walls.toFrac.every((x, at) => x === cell[at])) return walls;
  const walls = { ...made(data, size, cell, channels), toFrac: [...cell], channels };
  // Both sides of one cell are kept, for a change between regions and channels and back.
  if (held.length > 1) held.shift();
  held.push(walls);
  return walls;
}

function made(data: Uint8Array, [nx, ny, nz]: FieldShape, m: readonly number[], channels: boolean): Walls {
  const slab = nx * ny;
  const count = slab * nz;
  // Along x, then y, then z: what each pass leaves is four times the smoothed field and twice its rise, so the three together leave RISE times the rise.
  const smooth = new Int16Array(count);
  const rise = new Int16Array(count);
  for (let row = 0; row < count; row += nx) {
    for (let x = 0; x < nx; x += 1) {
      const before = data[4 * (row + (x === 0 ? nx - 1 : x - 1))];
      const after = data[4 * (row + (x === nx - 1 ? 0 : x + 1))];
      smooth[row + x] = before + 2 * data[4 * (row + x)] + after;
      rise[row + x] = after - before;
    }
  }
  const smoothTwice = new Int16Array(count);
  const riseX = new Int16Array(count);
  const riseY = new Int16Array(count);
  for (let start = 0; start < count; start += slab) {
    for (let y = 0; y < ny; y += 1) {
      const row = start + y * nx;
      const before = start + (y === 0 ? ny - 1 : y - 1) * nx;
      const after = start + (y === ny - 1 ? 0 : y + 1) * nx;
      for (let x = 0; x < nx; x += 1) {
        smoothTwice[row + x] = smooth[before + x] + 2 * smooth[row + x] + smooth[after + x];
        riseX[row + x] = rise[before + x] + 2 * rise[row + x] + rise[after + x];
        riseY[row + x] = smooth[after + x] - smooth[before + x];
      }
    }
  }
  const slopes = new Float32Array(3 * count);
  let steepest = 1;
  for (let z = 0; z < nz; z += 1) {
    const start = z * slab;
    const before = (z === 0 ? nz - 1 : z - 1) * slab;
    const after = (z === nz - 1 ? 0 : z + 1) * slab;
    for (let at = 0; at < slab; at += 1) {
      const to = 3 * (start + at);
      slopes[to] = riseX[before + at] + 2 * riseX[start + at] + riseX[after + at];
      slopes[to + 1] = riseY[before + at] + 2 * riseY[start + at] + riseY[after + at];
      slopes[to + 2] = smoothTwice[after + at] - smoothTwice[before + at];
      steepest = Math.max(steepest, Math.abs(slopes[to]), Math.abs(slopes[to + 1]), Math.abs(slopes[to + 2]));
    }
  }

  /** The field at a fractional point, filtered as a card's sampler does. */
  const softField = (a: number, b: number, c: number): number => {
    const x = c * nx - 0.5;
    const y = b * ny - 0.5;
    const z = a * nz - 0.5;
    const fx = Math.floor(x);
    const fy = Math.floor(y);
    const fz = Math.floor(z);
    const x0 = ((fx % nx) + nx) % nx;
    const y0 = ((fy % ny) + ny) % ny;
    const z0 = ((fz % nz) + nz) % nz;
    const x1 = x0 === nx - 1 ? 0 : x0 + 1;
    const near = 4 * (z0 * ny + y0) * nx;
    const right = 4 * (z0 * ny + (y0 === ny - 1 ? 0 : y0 + 1)) * nx;
    const over = z0 === nz - 1 ? -4 * z0 * slab : 4 * slab;
    const u = x - fx;
    const v = y - fy;
    const w = z - fz;
    const low = (1 - v) * ((1 - u) * data[near + 4 * x0] + u * data[near + 4 * x1]) + v * ((1 - u) * data[right + 4 * x0] + u * data[right + 4 * x1]);
    const high = (1 - v) * ((1 - u) * data[near + over + 4 * x0] + u * data[near + over + 4 * x1]) + v * ((1 - u) * data[right + over + 4 * x0] + u * data[right + over + 4 * x1]);
    return ((1 - w) * low + w * high) / 255;
  };
  /** How enclosed the wall beside a sample is, from 0 to 1: how solid the points along its normal are. */
  const enclosure = (at: number, x: number, y: number, z: number): number => {
    // The rise per unit of fractional position, then per scene unit along the scene's axes.
    const unit = 1 / RISE;
    const ga = slopes[3 * at + 2] * nz * unit;
    const gb = slopes[3 * at + 1] * ny * unit;
    const gc = slopes[3 * at] * nx * unit;
    const rx = m[0] * ga + m[1] * gb + m[2] * gc;
    const ry = m[3] * ga + m[4] * gb + m[5] * gc;
    const rz = m[6] * ga + m[7] * gb + m[8] * gc;
    const steep = Math.hypot(rx, ry, rz);
    if (steep < 1e-6) return 0;
    // One step along the slope to where the field is at the level, which is where a ray meets the wall.
    const spacings = steep / Math.max(Math.hypot(ga / nz, gb / ny, gc / nx), 1e-9);
    const off = Math.max(-REACH, Math.min(REACH, ((LEVEL - data[4 * at] / 255) / steep) * spacings)) / spacings;
    const side = channels ? 1 : -1;
    // What a scene unit along the slope is along the cell's axes.
    const da = (m[0] * rx + m[3] * ry + m[6] * rz) / steep;
    const db = (m[1] * rx + m[4] * ry + m[7] * rz) / steep;
    const dc = (m[2] * rx + m[5] * ry + m[8] * rz) / steep;
    let sum = 0;
    for (const [distance, weight] of OCCLUSION_STEPS) {
      const along = off + side * distance;
      const t = Math.min(1, Math.max(0, (softField((z + 0.5) / nz + along * da, (y + 0.5) / ny + along * db, (x + 0.5) / nx + along * dc) - LEVEL + SOLID_SPREAD) / (2 * SOLID_SPREAD)));
      const solid = t * t * (3 - 2 * t);
      sum += weight * (channels ? 1 - solid : solid);
    }
    return sum;
  };

  // A wall reads the samples of the cube it stands in, so only the corners of cubes the surface passes through need an enclosure.
  const beside = new Uint8Array(count);
  for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
    const corners = [];
    let some = 0;
    let all = 128;
    for (let corner = 0; corner < 8; corner += 1) {
      const i = corner & 1 && x === nx - 1 ? 0 : x + (corner & 1);
      const j = corner & 2 && y === ny - 1 ? 0 : y + ((corner >> 1) & 1);
      const k = corner & 4 && z === nz - 1 ? 0 : z + ((corner >> 2) & 1);
      const at = (k * ny + j) * nx + i;
      corners.push(at);
      some |= data[4 * at] & 128;
      all &= data[4 * at];
    }
    if (some && !all) for (const at of corners) beside[at] = 1;
  }

  const bytes = new Int8Array(4 * count);
  const unit = 127 / steepest;
  for (let at = 0; at < count; at += 1) {
    bytes[4 * at] = Math.round(slopes[3 * at] * unit);
    bytes[4 * at + 1] = Math.round(slopes[3 * at + 1] * unit);
    bytes[4 * at + 2] = Math.round(slopes[3 * at + 2] * unit);
    if (beside[at]) bytes[4 * at + 3] = Math.round(127 * enclosure(at, at % nx, Math.floor(at / nx) % ny, Math.floor(at / slab)));
  }
  return { bytes, steepest: steepest / RISE };
}
