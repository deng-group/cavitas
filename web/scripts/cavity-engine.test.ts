/** The page's own cavity engine on frameworks whose pores are known: the same structures and values as `tests/test_cavity_known_pores.py`. */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { CavityMap } from "../src/features/cavity/engine/cavities";

interface Frame { cell: number[][]; frac: number[][]; numbers: number[] }
const FRAMES = JSON.parse(readFileSync(new URL("../../tests/data/pores.json", import.meta.url), "utf8")) as Record<string, Frame>;
/** Alvarez radii, by atomic number. */
const RADII: Record<number, number> = { 1: 1.2, 6: 1.77, 7: 1.66, 8: 1.5, 12: 2.51, 13: 2.25, 14: 2.19, 29: 2.38, 30: 2.39 };
/** Diameters of the cavity and the window, and the families at a probe of 1.2 angstrom as count and diameter. */
const KNOWN: Record<string, [number, number, [number, number][]]> = {
  "SOD": [5.643, 1.999, [[2, 5.64]]],
  "LTA": [10.086, 3.831, [[1, 10.09], [1, 5.42]]],
  "CHA": [6.651, 3.359, [[3, 6.65], [3, 2.55]]],
  "AFI": [7.381, 6.946, [[1, 7.38]]],
  "Mg-MOF-74": [10.664, 10.125, [[1, 10.66]]],
  "ZIF-8": [11.365, 3.223, [[1, 11.37]]],
  "HKUST-1": [11.238, 6.506, [[1, 11.24], [1, 10.98], [2, 5.45]]],
  "ALF": [4.686, 2.163, [[2, 4.69], [6, 4.11]]],
};

function read(map: CavityMap, cell: number[][], frac: number[][], numbers: number[]): CavityMap {
  return map.read(cell.flat(), Float64Array.from(frac.flat()), Float64Array.from(numbers, (z) => RADII[z]!));
}

describe("the page's cavity engine", () => {
  const map = new CavityMap(); // one for all, as a run's frames share it
  test.each(Object.keys(KNOWN))("%s", (name) => {
    const frame = FRAMES[name]!, [cavity, window, families] = KNOWN[name]!;
    read(map, frame.cell, frame.frac, frame.numbers);
    expect(map.network.givenUp).toBe(0);
    const widest = Math.max(...map.nodeHeight);
    expect(Math.abs(2 * widest - cavity)).toBeLessThan(0.002);
    let low = 0, high = widest;
    while (high - low > 1e-4) {
      const probe = (low + high) / 2;
      if (map.cut({ probe, separation: probe }).cavities.some((c) => c.kind === "channel")) low = probe; else high = probe;
    }
    expect(Math.abs(2 * low - window)).toBeLessThan(0.06);
    const found = new Map<string, number>();
    for (const c of map.cut({ probe: 1.2 }).cavities) found.set((2 * c.radius).toFixed(2), (found.get((2 * c.radius).toFixed(2)) ?? 0) + 1);
    expect([...found].map(([d, n]) => [n, Number(d)]).sort((a, b) => b[1]! - a[1]!)).toEqual(families);
  });

  test("a crystal with no empty space has no cavities", () => {
    read(map, [[0, 1.8, 1.8], [1.8, 0, 1.8], [1.8, 1.8, 0]], [[0, 0, 0]], [29]);
    expect(map.cut({ probe: 0.25 }).cavities).toEqual([]);
  });

  test("one atom in a cell, whose copies all tie, gives up no path", () => {
    read(map, [[5, 0, 0], [0, 5, 0], [0, 0, 5]], [[0, 0, 0]], [1]);
    expect(map.network.givenUp).toBe(0);
    const [only, ...others] = map.cut({ probe: 0.25 }).cavities;
    expect(others).toEqual([]);
    expect(only!.dimensions).toBe(3);
    expect(only!.radius).toBeCloseTo(3.13, 3);
  });

  test("shaken frames, one after another, keep no more copies of the atoms than the widest sphere needs", () => {
    const run = new CavityMap();
    let seed = 7;
    const shake = () => { seed = (seed * 48271) % 2147483647; return (seed / 2147483647 - 0.5) * 0.02; };
    for (const name of ["LTA", "HKUST-1", "ZIF-8"]) for (let f = 0; f < 12; f++) {
      const frame = FRAMES[name]!;
      read(run, frame.cell, frame.frac.map((x) => x.map((v) => v + shake())), frame.numbers);
      expect(run.network.givenUp).toBe(0);
      expect(run.network.crystal.margin).toBeLessThan(25);
    }
  });
});
