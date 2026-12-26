import { Matrix3 } from "three";
import { describe, expect, it } from "vitest";
import type { FieldShape } from "../src/viewer/field-pyramid";
import { fieldWalls } from "../src/viewer/field-walls";
import { OCCLUSION_STEPS, SOLID_SPREAD } from "../src/viewer/surface-shading";

const wrap = (index: number, count: number) => ((index % count) + count) % count;
/** Å a grid spacing. */
const SPACING = 0.25;

/** A field of round bodies in a repeating cell, as a region field is: high inside, low outside, a few samples between. Centres are fractional along the texture axes, radii in grid spacings. */
function bodies([nx, ny, nz]: FieldShape, centres: number[][]): Uint8Array {
  const data = new Uint8Array(4 * nx * ny * nz);
  for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
    let highest = 0;
    for (const [cx, cy, cz, radius] of centres) {
      const away = [((x + 0.5) / nx - cx), ((y + 0.5) / ny - cy), ((z + 0.5) / nz - cz)].map((d, axis) => (d - Math.round(d)) * [nx, ny, nz][axis]);
      highest = Math.max(highest, 0.5 + (radius - Math.hypot(...away)) / 4);
    }
    data[4 * ((z * ny + y) * nx + x)] = Math.round(255 * Math.min(1, Math.max(0, highest)));
  }
  return data;
}
/** Fractional from scene coordinates for a box of these samples, the fractional axes being texture z, y and x. */
const boxOf = ([nx, ny, nz]: FieldShape) => new Matrix3().set(1 / (nz * SPACING), 0, 0, 0, 1 / (ny * SPACING), 0, 0, 0, 1 / (nx * SPACING));

describe("a wall in one read: the field's slope", () => {
  const size: FieldShape = [14, 11, 9];
  const [nx, ny, nz] = size;
  const data = bodies(size, [[0.2, 0.3, 0.4, 3], [0.75, 0.6, 0.8, 2.5], [0.95, 0.05, 0.5, 2]]);
  const walls = fieldWalls(data, size, boxOf(size), true);
  const sample = (x: number, y: number, z: number) => data[4 * ((wrap(z, nz) * ny + wrap(y, ny)) * nx + wrap(x, nx))];
  /** Half the difference either side of a sample, smoothed across the other axes, from the twenty-seven samples around it. */
  const smoothedSlope = (x: number, y: number, z: number) => {
    const smooth = [1 / 4, 2 / 4, 1 / 4];
    const steep = [-0.5, 0, 0.5];
    const slope = [0, 0, 0];
    for (let k = -1; k <= 1; k += 1) for (let j = -1; j <= 1; j += 1) for (let i = -1; i <= 1; i += 1) {
      const value = sample(x + i, y + j, z + k);
      slope[0] += steep[i + 1] * smooth[j + 1] * smooth[k + 1] * value;
      slope[1] += smooth[i + 1] * steep[j + 1] * smooth[k + 1] * value;
      slope[2] += smooth[i + 1] * smooth[j + 1] * steep[k + 1] * value;
    }
    return slope;
  };

  it("is the smoothed difference of the neighbours at every sample, over the steepest there is, across the cell's faces too", () => {
    let steepest = 0;
    for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) steepest = Math.max(steepest, ...smoothedSlope(x, y, z).map(Math.abs));
    let farthest = 0;
    for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
      const at = 4 * ((z * ny + y) * nx + x);
      smoothedSlope(x, y, z).forEach((rise, axis) => { farthest = Math.max(farthest, Math.abs(walls.bytes[at + axis] - (127 * rise) / steepest)); });
    }
    expect(farthest).toBeLessThanOrEqual(0.51);
    expect(walls.steepest).toBeCloseTo(steepest / 255, 9);
  });

  it("is made once for a field, a cell and a side, and is nothing where the field is flat", () => {
    expect(fieldWalls(data, size, boxOf(size), true)).toBe(walls);
    const regions = fieldWalls(data, size, boxOf(size), false);
    expect(regions).not.toBe(walls);
    expect(fieldWalls(data, size, boxOf(size), true)).toBe(walls);
    expect(fieldWalls(data, size, boxOf(size), false)).toBe(regions);
    expect(fieldWalls(new Uint8Array(4 * 27), [3, 3, 3], boxOf([3, 3, 3]), true).bytes.some((byte) => byte !== 0)).toBe(false);
  });
});

describe("a wall in one read: how enclosed it is", () => {
  const size: FieldShape = [44, 40, 36];
  const [nx, ny, nz] = size;
  // Bodies from under two ångström across to four, two of them with their walls half an ångström apart.
  const data = bodies(size, [[0.2, 0.25, 0.25, 4], [0.7, 0.7, 0.3, 8], [0.382, 0.7, 0.3, 3.5], [0.7, 0.25, 0.75, 7], [0.3, 0.7, 0.75, 5]]);
  const at = (point: number[]) => point.map((x, axis) => x * size[axis] - 0.5);
  const read = (source: (index: number) => number, point: number[]) => {
    const p = at(point);
    const base = p.map(Math.floor);
    let sum = 0;
    for (let corner = 0; corner < 8; corner += 1) {
      const step = [corner & 1, (corner >> 1) & 1, corner >> 2];
      let weight = 1;
      step.forEach((up, axis) => { weight *= up ? p[axis] - base[axis] : 1 - p[axis] + base[axis]; });
      sum += weight * source((wrap(base[2] + step[2], nz) * ny + wrap(base[1] + step[1], ny)) * nx + wrap(base[0] + step[0], nx));
    }
    return sum;
  };
  const field = (point: number[]) => read((index) => data[4 * index], point) / 255;
  const rise = (point: number[]) => [0, 1, 2].map((axis) => {
    const step = [0, 0, 0];
    step[axis] = 0.5 / size[axis];
    return field(point.map((x, i) => x + step[i])) - field(point.map((x, i) => x - step[i]));
  });

  for (const channels of [true, false]) it(`is what the five reads along the normal find, ${channels ? "in the channels' solid" : "between regions"}`, () => {
    const walls = fieldWalls(data, size, boxOf(size), channels);
    let seed = 5;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let points = 0;
    let sum = 0;
    let most = 0;
    let deepest = 0;
    while (points < 400) {
      let point = [random(), random(), random()];
      if (Math.abs(field(point) - 0.5) > 0.3) continue;
      // Onto the wall, along the slope.
      let slope = rise(point);
      for (let turn = 0; turn < 6; turn += 1) {
        slope = rise(point);
        const steep = slope.reduce((total, x) => total + x * x, 0);
        if (steep < 1e-6) break;
        point = point.map((x, axis) => x + ((0.5 - field(point)) * slope[axis]) / steep / size[axis]);
      }
      if (Math.abs(field(point) - 0.5) > 0.01) continue;
      const length = Math.hypot(...slope) * (channels ? 1 : -1);
      const normal = slope.map((x) => x / length);
      let expected = 0;
      for (const [distance, weight] of OCCLUSION_STEPS) {
        const t = Math.min(1, Math.max(0, (field(point.map((x, axis) => x + (normal[axis] * distance) / SPACING / size[axis])) - 0.5 + SOLID_SPREAD) / (2 * SOLID_SPREAD)));
        const solid = t * t * (3 - 2 * t);
        expected += weight * (channels ? 1 - solid : solid);
      }
      const off = Math.abs(read((index) => walls.bytes[4 * index + 3], point) / 127 - expected);
      points += 1;
      sum += off;
      most = Math.max(most, off);
      deepest = Math.max(deepest, expected);
    }
    expect(deepest).toBeGreaterThan(0.25);
    expect(sum / points).toBeLessThan(0.03);
    expect(most).toBeLessThan(0.2);
  });

  it("is quick for a cell's grid", () => {
    const large: FieldShape = [68, 68, 68];
    const body = bodies(large, [[0.25, 0.25, 0.25, 14], [0.75, 0.75, 0.25, 14], [0.75, 0.25, 0.75, 14], [0.25, 0.75, 0.75, 14]]);
    const began = performance.now();
    fieldWalls(body, large, boxOf(large), true);
    const took = performance.now() - began;
    console.log(`68 cubed: ${took.toFixed(1)} ms`);
    expect(took).toBeLessThan(2000);
  });
});
