import { describe, expect, it } from "vitest";
import { tetrahedron } from "../src/viewer/periodic-tetra";
import { drawnField } from "../src/viewer/gl/region-drawn-field";
import { fieldOf } from "../src/viewer/gl/region-fields";

/** The arithmetic the field shaders rest on (`gl/region-sampling.ts`, `surface-shading.ts`), worked here in plain numbers against the definitions it replaces. */

/** A seeded stream of numbers from 0 to 1. */
const stream = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 2 ** 32;
};
const wrap = (index: number, count: number) => ((index % count) + count) % count;

describe("the six-tetrahedron interpolant in two filtered reads", () => {
  const shape = [5, 4, 3];
  const random = stream(7);
  const values = Float64Array.from({ length: 60 }, () => random());
  const sample = (i: number, j: number, k: number) => values[(wrap(i, 5) * 4 + wrap(j, 4)) * 3 + wrap(k, 3)];
  /** What a filtering sampler returns at a point given in sample indices: the eight samples around it, weighed along each axis. */
  const filtered = (point: number[]) => {
    const base = point.map(Math.floor);
    let sum = 0;
    for (let corner = 0; corner < 8; corner += 1) {
      let weight = 1;
      const at = [0, 0, 0];
      for (let axis = 0; axis < 3; axis += 1) {
        const upper = (corner >> axis) & 1;
        weight *= upper ? point[axis] - base[axis] : 1 - (point[axis] - base[axis]);
        at[axis] = base[axis] + upper;
      }
      sum += weight * sample(at[0], at[1], at[2]);
    }
    return sum;
  };
  const twoReads = (f: number[]) => {
    const p = f.map((x, axis) => (x - Math.floor(x)) * shape[axis] - 0.5);
    const base = p.map(Math.floor);
    const w = p.map((x, axis) => x - base[axis]);
    const largest = Math.max(...w), smallest = Math.min(...w), middle = w[0] + w[1] + w[2] - largest - smallest;
    const first = base.map((b, axis) => b + (w[axis] >= largest ? (largest - middle) / Math.max(1 - middle, 1e-20) : 0));
    const second = base.map((b, axis) => b + 1 - (w[axis] <= smallest ? 1 - smallest / Math.max(middle, 1e-20) : 0));
    return (1 - middle) * filtered(first) + middle * filtered(second);
  };

  it("equals the four weighed vertices at points all over the cell, on its faces and where offsets tie", () => {
    const points: number[][] = [[0.5, 0.5, 0.5], [0.1, 0.1, 0.7], [0.3, 0.625, 0.625], [0, 0, 0], [0.999, 0.001, 0.5], [0.1, 0.375, 0.5]];
    for (let at = 0; at < 2000; at += 1) points.push([random() * 3 - 1, random() * 3 - 1, random() * 3 - 1]);
    for (const f of points) {
      const corners = tetrahedron(f, shape);
      let expected = 0;
      corners.corners.forEach((corner, vertex) => { expected += corners.weights[vertex] * sample(corner[0], corner[1], corner[2]); });
      expect(twoReads(f)).toBeCloseTo(expected, 9);
    }
  });
});

describe("the cubic B-spline's slope in two filtered reads an axis", () => {
  const random = stream(11);
  const samples = Float64Array.from({ length: 9 }, () => random());
  const at = (index: number) => samples[wrap(index, 9)];
  const linear = (x: number) => { const base = Math.floor(x); return at(base) * (1 - (x - base)) + at(base + 1) * (x - base); };
  const spline = (x: number) => {
    const base = Math.floor(x), t = x - base;
    const w0 = (1 - t) ** 3 / 6, w1 = (4 - 6 * t * t + 3 * t ** 3) / 6, w3 = t ** 3 / 6, w2 = 1 - w0 - w1 - w3;
    return w0 * at(base - 1) + w1 * at(base) + w2 * at(base + 1) + w3 * at(base + 2);
  };
  const slope = (x: number) => {
    const base = Math.floor(x), t = x - base;
    const rise = 0.5 + t - t * t;
    return rise * (linear(base + 1 + (0.5 * t * t) / rise) - linear(base - 1 + (2 * t - 1.5 * t * t) / rise));
  };

  it("is the spline's own derivative, and its two read points stay inside their pairs of samples", () => {
    for (let trial = 0; trial < 500; trial += 1) {
      const x = random() * 12 - 2, h = 1e-4;
      expect(slope(x)).toBeCloseTo((spline(x + h) - spline(x - h)) / (2 * h), 6);
      const t = x - Math.floor(x), rise = 0.5 + t - t * t;
      for (const offset of [(2 * t - 1.5 * t * t) / rise, (0.5 * t * t) / rise]) {
        expect(offset).toBeGreaterThanOrEqual(0);
        expect(offset).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe("a frame's field with a region hidden", () => {
  const shape = [6, 6, 6];
  const labels = new Uint8Array(216);
  for (let i = 0; i < 6; i += 1) for (let j = 0; j < 6; j += 1) for (let k = 0; k < 6; k += 1) {
    if (j >= 1 && j <= 4 && k >= 1 && k <= 4 && i >= 1 && i <= 4) labels[(i * 6 + j) * 6 + k] = i <= 2 ? 1 : 2;
  }
  const grid = { dtype: "u8", shape: [216], chunks: [Buffer.from(labels).toString("base64")], grid: shape } as never;
  const field = fieldOf(grid);

  it("is the field itself when every region is drawn", () => {
    const drawn = new Uint8Array(256);
    drawn[1] = drawn[2] = 1;
    expect(drawnField(grid, drawn)).toBe(field);
  });

  it("holds nothing at a hidden region's points and falls off smoothly across the wall it leaves", () => {
    const drawn = new Uint8Array(256);
    drawn[1] = 1;
    const made = drawnField(grid, drawn);
    expect(made).not.toBe(field);
    for (let at = 0; at < 216; at += 1) {
      if (field[4 * at + 1] === 2) expect([made[4 * at], made[4 * at + 1]]).toEqual([0, 0]);
      if (field[4 * at + 1] === 1) expect(made[4 * at + 1]).toBe(1);
    }
    // Along i through the middle of the two regions: region 1's last layer faces the hidden region, so its inside-ness is under what it was with the neighbour drawn, as at its other face.
    const along = (i: number, data: Uint8Array) => data[4 * ((i * 6 + 3) * 6 + 3)];
    expect(along(2, made)).toBeLessThan(along(2, field));
    expect(Math.abs(along(2, made) - along(1, made))).toBeLessThanOrEqual(2);
  });
});
