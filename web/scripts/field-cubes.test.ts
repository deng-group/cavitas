import { describe, expect, it } from "vitest";
import { FARTHEST, fieldCubes } from "../src/viewer/field-cubes";
import { tetrahedron } from "../src/viewer/periodic-tetra";

type Size = [number, number, number];

function noise(seed: number): () => number {
  let state = seed;
  return () => ((state = (state * 1103515245 + 12345) >>> 0) / 2 ** 32);
}

/** A field in red over texture axes x, y, z: round bodies with soft edges, or plain noise. */
function field([nx, ny, nz]: Size, seed: number, smooth: boolean): Uint8Array {
  const random = noise(seed);
  const data = new Uint8Array(4 * nx * ny * nz);
  const centres: number[][] = [];
  for (let one = 0; one < 3; one += 1) centres.push([random() * nx, random() * ny, random() * nz]);
  const wrapped = (a: number, b: number, n: number) => Math.min(Math.abs(a - b), n - Math.abs(a - b));
  for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
    let value = 0;
    for (const [cx, cy, cz] of centres) value = Math.max(value, 255 / (1 + Math.exp(Math.hypot(wrapped(x, cx, nx), wrapped(y, cy, ny), wrapped(z, cz, nz)) - 3)));
    data[4 * ((z * ny + y) * nx + x)] = smooth ? Math.round(value) : Math.floor(random() * 256);
  }
  return data;
}

const byteOf = (cubes: Uint32Array, cube: number, byte: number) => (cubes[2 * cube + (byte >> 2)] >>> (8 * (byte & 3))) & 255;

describe("one read a cube", () => {
  const cases: [Size, boolean][] = [[[13, 9, 11], true], [[7, 8, 6], false], [[17, 5, 1], true], [[16, 16, 16], true]];
  for (const [size, smooth] of cases) {
    it(`holds each cube's samples, or how far its side reaches each way (${size.join(" x ")}${smooth ? "" : ", noise"})`, () => {
      const [nx, ny, nz] = size;
      const data = field(size, 7 * nx + nz, smooth);
      const cubes = fieldCubes(data, size);
      const place = (x: number, y: number, z: number) => ((((z % nz) + nz) % nz) * ny + (((y % ny) + ny) % ny)) * nx + (((x % nx) + nx) % nx);
      const samples = (x: number, y: number, z: number) => {
        const values: number[] = [];
        for (let byte = 0; byte < 8; byte += 1) values.push(data[4 * place(x + ((byte >> 2) & 1), y + ((byte >> 1) & 1), z + (byte & 1))]);
        return values;
      };
      const side = (x: number, y: number, z: number) => {
        const values = samples(x, y, z);
        return values.every((value) => value < 128) ? -1 : values.every((value) => value >= 128) ? 1 : 0;
      };
      const farthest = Math.min(FARTHEST, 3 * Math.max(nx, ny, nz));
      for (let z = 0; z < nz; z += 1) for (let y = 0; y < ny; y += 1) for (let x = 0; x < nx; x += 1) {
        const own = side(x, y, z);
        const bytes: number[] = [];
        for (let byte = 0; byte < 8; byte += 1) bytes.push(byteOf(cubes, place(x, y, z), byte));
        if (own === 0) {
          expect(bytes).toEqual(samples(x, y, z));
          continue;
        }
        expect(bytes.every((byte) => (byte >= 128) === (own > 0))).toBe(true);
        for (let way = 0; way < 8; way += 1) {
          const [sx, sy, sz] = [way & 4 ? 1 : -1, way & 2 ? 1 : -1, way & 1 ? 1 : -1];
          let reach = 1;
          grow: for (; reach < farthest; reach += 1) {
            for (let a = 0; a <= reach; a += 1) for (let b = 0; b <= reach; b += 1) for (let c = 0; c <= reach; c += 1) {
              if (Math.max(a, b, c) === reach && side(x + sx * a, y + sy * b, z + sz * c) !== own) break grow;
            }
          }
          const held = bytes[way] & 127;
          if (reach === farthest) expect(held).toBe(FARTHEST);
          else expect(held).toBe(reach);
        }
      }
    });
  }
  it("gives the interpolant the march had, from the samples alone", () => {
    const size: Size = [8, 7, 6];
    const data = field(size, 5, true);
    const cubes = fieldCubes(data, size);
    const random = noise(11);
    const shape = [size[2], size[1], size[0]];
    let compared = 0;
    for (let one = 0; one < 4000; one += 1) {
      const point = [random() * 2, random() * 2 - 1, random()];
      const { corners, weights } = tetrahedron(point, shape);
      const expected = corners.reduce((sum, [i, j, k], at) => sum + weights[at] * data[4 * ((i * size[1] + j) * size[0] + k)], 0);
      const q = point.map((x, axis) => (x - Math.floor(x)) * shape[axis] - 0.5);
      const base = q.map(Math.floor);
      const w = q.map((x, axis) => x - base[axis]);
      const [i, j, k] = base.map((x, axis) => ((x % shape[axis]) + shape[axis]) % shape[axis]);
      const cube = (i * size[1] + j) * size[0] + k;
      const bytes: number[] = [];
      for (let byte = 0; byte < 8; byte += 1) bytes.push(byteOf(cubes, cube, byte));
      if (new Set(bytes.map((byte) => byte >= 128)).size < 2) continue;
      const order = [0, 1, 2].sort((a, b) => w[b] - w[a] || a - b);
      const first = 1 << order[0];
      const second = 7 - (1 << order[2]);
      const value = bytes[0] * (1 - w[order[0]]) + bytes[first] * (w[order[0]] - w[order[1]]) + bytes[second] * (w[order[1]] - w[order[2]]) + bytes[7] * w[order[2]];
      expect(value).toBeCloseTo(expected, 9);
      compared += 1;
    }
    expect(compared).toBeGreaterThan(200);
  });
  it("is made once for each field", () => {
    const data = field([5, 6, 7], 2, true);
    expect(fieldCubes(data, [5, 6, 7])).toBe(fieldCubes(data, [5, 6, 7]));
  });
  it("is quick for a cell's grid", () => {
    const data = field([68, 68, 68], 4, true);
    const began = performance.now();
    fieldCubes(data, [68, 68, 68]);
    console.log("68 cubed:", (performance.now() - began).toFixed(1), "ms");
  });
});
