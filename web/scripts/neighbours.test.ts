/** Neighbours across the cell's faces, against every pair of copies looked at one by one. */
import { describe, expect, it } from "vitest";
import { neighboursWithin, type Neighbours } from "../src/lib/neighbours";

let state = 1;
const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
const CELLS = {
  "a large cell": [[14, 0, 0], [0, 15, 0], [0, 0, 16]],
  "a slanted cell": [[12, 0, 0], [5, 11, 0], [-4, 3, 10]],
  "a cell thinner than the distance": [[2.5, 0, 0], [0.7, 3, 0], [0, 0.4, 20]],
};
type Rows = number[][];
const cartesian = (at: number[], cell: Rows) => [0, 1, 2].map((axis) => at[0] * cell[0][axis] + at[1] * cell[1][axis] + at[2] * cell[2][axis]);
/** Atoms given as far as `spread` cells from the middle, as an unwrapped run gives them. */
const placed = (count: number, cell: Rows, spread: number) =>
  Float64Array.from(Array.from({ length: count }, () => cartesian([random() - 0.5, random() - 0.5, random() - 0.5].map((value) => value * spread), cell)).flat());
const listed = ({ starts, sites, images, distances }: Neighbours) => Array.from({ length: starts.length - 1 }, (_, site) =>
  Array.from({ length: starts[site + 1] - starts[site] }, (_, entry) => starts[site] + entry)
    .map((at) => `${sites[at]}:${[...images.slice(3 * at, 3 * at + 3)]}:${distances[at].toFixed(2)}`).sort());

/** The same, by looking at every copy within `far` cells. */
function slowly(positions: Float64Array, cell: Rows, distance: number, far: number): string[][] {
  const count = positions.length / 3;
  return Array.from({ length: count }, (_, site) => {
    const near: string[] = [];
    for (let other = 0; other < count; other += 1) for (let i = -far; i <= far; i += 1) for (let j = -far; j <= far; j += 1) for (let k = -far; k <= far; k += 1) {
      if (other === site && !i && !j && !k) continue;
      const step = cartesian([i, j, k], cell), apart = Math.hypot(...step.map((value, axis) => positions[3 * other + axis] + value - positions[3 * site + axis]));
      if (apart <= distance) near.push(`${other}:${[i, j, k]}:${Math.fround(apart).toFixed(2)}`);
    }
    return near.sort();
  });
}

describe("the neighbours of every atom", () => {
  for (const [name, cell] of Object.entries(CELLS)) it(`are those of every copy looked at, in ${name}`, () => {
    for (const [count, spread] of [[1, 1], [7, 1], [40, 3]]) {
      const positions = placed(count, cell, spread);
      expect(listed(neighboursWithin(positions, cell, 4))).toEqual(slowly(positions, cell, 4, spread + 3));
    }
  });
  it("are those of the atoms asked for alone, and leave out a place that is missing", () => {
    const cell = CELLS["a slanted cell"], positions = placed(30, cell, 1);
    positions.fill(NaN, 9, 12);
    const every = listed(neighboursWithin(positions, cell, 5)), some = listed(neighboursWithin(positions, cell, 5, [4, 2]));
    expect(every[3]).toEqual([]);
    expect(every.flat().some((entry) => entry.startsWith("3:"))).toBe(false);
    expect(some).toEqual(every.map((near, site) => (site === 4 || site === 2 ? near : [])));
  });
});
