import { describe, expect, it } from "vitest";
import { bakeMedium } from "../src/viewer/far-cells";

const cube = [[10, 0, 0], [0, 10, 0], [0, 0, 10]];
const voxelVolume = 1000 / 8 ** 3;
const total = (medium: Float32Array) => {
  let sum = 0;
  for (let at = 3; at < medium.length; at += 4) sum += medium[at];
  return sum * voxelVolume;
};

describe("the cell under study baked into the far copies' medium", () => {
  it("spreads an atom's cross-section times its opacity over the voxels around it, in its colour at the light's mean strength", () => {
    const medium = bakeMedium(cube, [{ centre: [5, 5, 5], radius: 1, color: 0xff0000, alpha: 0.5 }], [], null);
    expect(total(medium)).toBeCloseTo(Math.PI * 0.5, 5);
    const at = 4 * ((4 * 8 + 4) * 8 + 4);
    expect([...medium.slice(at, at + 3)].map((value) => Number(value.toFixed(3)))).toEqual([0.5, 0, 0]);
  });

  it("keeps a marker's shell apart from the solid, at its own colour", () => {
    const medium = bakeMedium(cube, [{ centre: [5, 5, 5], radius: 3, color: 0x0000ff, alpha: 0.2, shell: true }], [], null);
    expect(total(medium.subarray(0, medium.length / 3))).toBe(0);
    expect(total(medium)).toBeCloseTo(Math.PI * 9 * 0.2, 5);
    const at = medium.length / 3 + 4 * ((4 * 8 + 4) * 8 + 4);
    expect(medium[at + 2]).toBeCloseTo(1, 5);
  });

  it("wraps an atom across the cell's faces, as the lattice repeats it", () => {
    const medium = bakeMedium(cube, [{ centre: [0, 0, 0], radius: 1, color: 0x00ff00, alpha: 1 }], [], null);
    expect(medium[3]).toBeGreaterThan(0);
    expect(medium[medium.length / 3 - 1]).toBeCloseTo(medium[3], 6);
    expect(total(medium)).toBeCloseTo(Math.PI, 5);
  });

  it("counts a stick by half its side's area, each half in its own atom's colour", () => {
    const medium = bakeMedium(cube, [], [{ start: [2, 5, 5], end: [8, 5, 5], radius: 0.2, startColor: 0xff0000, endColor: 0x0000ff, alpha: 1 }], null);
    expect(total(medium)).toBeCloseTo(Math.PI * 0.2 * 6 / 2, 5);
    const left = 4 * ((4 * 8 + 4) * 8 + 1), right = 4 * ((4 * 8 + 4) * 8 + 6);
    expect(medium[left] > medium[left + 2]).toBe(true);
    expect(medium[right + 2] > medium[right]).toBe(true);
  });

  it("lays a density surface's triangle in the overlay, crossed both ways, at the share rest shows", () => {
    const medium = bakeMedium(cube, [], [], null, [{ centre: [5, 5, 5], area: 2, color: 0xff00ff, alpha: 0.5, overlay: true }]);
    expect(total(medium.subarray(0, 2 * medium.length / 3))).toBe(0);
    expect(total(medium)).toBeCloseTo(2 / 2 * 0.5 * 0.12, 5);
  });

  it("crosses a region's wall at half its area, entering and leaving, its traced faces counted at two thirds", () => {
    const labels = new Uint8Array(8);
    labels[0] = 1;
    const medium = bakeMedium(cube, [], [], { labels, shape: [2, 2, 2], paint: (label) => label ? { color: 0x00ff00, alpha: 0.4 } : null });
    expect(total(medium)).toBeCloseTo(6 * 25 / 1.5 / 2 * 0.4, 5);
    expect(total(medium.subarray(0, medium.length / 3))).toBe(0);
  });
});
