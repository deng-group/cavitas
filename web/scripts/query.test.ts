/**
 * The Find box: every row of the table in `docs/selection.md`, how the words
 * combine, and what it says when it cannot read a query.
 */
import { describe, expect, it } from "vitest";
import { findAtoms, type FindContext } from "../src/lib/query";
import { nearestImage } from "../src/lib/measure";
import type { LatticeDocument, Mat3, SceneDocument, Vec3 } from "../src/types";

const cubic: LatticeDocument = {
  matrix: [[12, 0, 0], [0, 12, 0], [0, 0, 12]],
  inverse: [[1 / 12, 0, 0], [0, 1 / 12, 0], [0, 0, 1 / 12]],
  lengths: [12, 12, 12],
  angles: [90, 90, 90],
  volume: 1728,
};

// 0 O, 1 H, 2 H (a water, the guest); 3 Ne, 4 Ne across a face; 5 Zn bonded to 3 across it.
const positions: Vec3[] = [[6, 6, 6], [6.96, 6, 6.2], [5.7, 6.9, 5.6], [1.25, 3, 9], [10.75, 3, 9], [11, 3, 9]];
const document = {
  lattice: cubic,
  sites: positions.map((cartesian, at) => ({ symbol: ["O", "H", "H", "Ne", "Ne", "Zn"][at], cartesian, fractional: [0, 0, 0] })),
  guestIndices: [0, 1, 2],
  bonds: [{ start: 0, end: 1, length: 0.98, strain: 0 }, { start: 0, end: 2, length: 0.98, strain: 0 }],
  crossBonds: [{ start: 3, end: 5, length: 2.25, strain: 0, image: [-1, 0, 0] }],
} as unknown as SceneDocument;

const context = (selected: number[] = []): FindContext => ({ document, positions: () => positions, selected });
const find = (text: string, selected: number[] = []) => findAtoms(text, context(selected));

describe("the Find box", () => {
  it("reads every row of the guide's table", () => {
    expect(find("O")).toEqual({ sites: [0] });
    expect(find("Zn")).toEqual({ sites: [5] });
    expect(find("12")).toEqual({ error: "index 12 is past the last atom (5)" });
    expect(find("4")).toEqual({ sites: [4] });
    expect(find("3-5")).toEqual({ sites: [3, 4, 5] });
    expect(find("guest")).toEqual({ sites: [0, 1, 2] });
    expect(find("framework")).toEqual({ sites: [3, 4, 5] });
    expect(find("all")).toEqual({ sites: [0, 1, 2, 3, 4, 5] });
    expect(find("O, 4")).toEqual({ sites: [0, 4] });
    expect(find("O 4")).toEqual({ sites: [0, 4] });
    expect(find("O or 4")).toEqual({ sites: [0, 4] });
    expect(find("H and guest")).toEqual({ sites: [1, 2] });
    expect(find("not H")).toEqual({ sites: [0, 3, 4, 5] });
    expect(find("within 3 of 3")).toEqual({ sites: [3, 4, 5] });
    expect(find("bonded to 0")).toEqual({ sites: [1, 2] });
  });

  it("reads words in any case, and an element in its proper case", () => {
    expect(find("ne")).toEqual({ sites: [3, 4] });
    expect(find("NE AND NOT 3")).toEqual({ sites: [4] });
    expect(find("zn")).toEqual({ sites: [5] });
  });

  it("binds and, not, within and bonded to before the comma, and groups with parentheses", () => {
    expect(find("H, Ne and 3")).toEqual({ sites: [1, 2, 3] });
    expect(find("(H, Ne) and not 1")).toEqual({ sites: [2, 3, 4] });
    expect(find("not H, Zn")).toEqual({ sites: [0, 3, 4, 5] });
    expect(find("bonded to 0, 3")).toEqual({ sites: [1, 2, 3] });
    expect(find("bonded to (0, 3)")).toEqual({ sites: [1, 2, 5] });
  });

  it("reads the guide's worked examples as the guide says", () => {
    expect(find("H, Ne and 4")).toEqual({ sites: [1, 2, 4] });
    expect(find("(H, Ne) and not 1")).toEqual({ sites: [2, 3, 4] });
    expect(find("Zn or bonded to Zn")).toEqual({ sites: [3, 5] });
    expect(find("within 3 of selected", [5])).toEqual({ sites: [3, 4, 5] });
  });

  it("follows a bond across a face both ways, and leaves out what it started from", () => {
    expect(find("bonded to 5")).toEqual({ sites: [3] });
    expect(find("bonded to (3, 5)")).toEqual({ sites: [] });
    expect(find("bonded to H")).toEqual({ sites: [0] });
  });

  it("measures within through the nearest image, and includes the atom it measures from", () => {
    // 3 and 4 are 9.5 Å apart as drawn, 2.5 Å through the face.
    expect(find("within 2.6 of 4")).toEqual({ sites: [3, 4, 5] });
    expect(find("within 2.4 of 4")).toEqual({ sites: [4, 5] });
    expect(find("within 1.1 of O")).toEqual({ sites: [0, 1, 2] });
    expect(find("within 1 of selected", [5])).toEqual({ sites: [4, 5] });
    expect(find("Ne and within 1 of selected", [5])).toEqual({ sites: [4] });
  });

  it("agrees with every pair measured one by one, in a skewed cell", () => {
    const matrix: Mat3 = [[10, 0, 0], [5, 8.66, 0], [2, 3, 9]];
    const [a, b, c] = matrix;
    const det = a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const cof = (r: number, s: number) => {
      const m = matrix.filter((_, i) => i !== r).map((row) => row.filter((_, j) => j !== s));
      return ((r + s) % 2 ? -1 : 1) * (m[0][0] * m[1][1] - m[0][1] * m[1][0]);
    };
    const lattice = { matrix, inverse: [0, 1, 2].map((i) => [0, 1, 2].map((j) => cof(j, i) / det)) as Mat3, lengths: [0, 0, 0], angles: [0, 0, 0], volume: Math.abs(det) } as LatticeDocument;
    let seed = 11;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const points: Vec3[] = Array.from({ length: 300 }, () => [random() * 17, random() * 12, random() * 9]);
    const many = { ...document, lattice, sites: points.map((cartesian) => ({ symbol: "C", cartesian, fractional: [0, 0, 0] })), guestIndices: [] } as unknown as SceneDocument;
    for (const radius of [0.8, 2.5, 4]) {
      const result = findAtoms(`within ${radius} of 0-4`, { document: many, positions: () => points, selected: [] });
      const expected = points.flatMap((point, site) =>
        [0, 1, 2, 3, 4].some((centre) => nearestImage(points[centre], point, lattice).distance <= radius) ? [site] : []);
      expect(result).toEqual({ sites: expected });
    }
  });

  it("says which word it could not read", () => {
    expect(find("")).toEqual({ error: "nothing to find" });
    expect(find("Xx")).toEqual({ error: '"Xx" is not an element or a word I know' });
    expect(find("O and")).toEqual({ error: 'something to find is missing after "and"' });
    expect(find("and O")).toEqual({ error: '"and" needs something before it' });
    expect(find("within of 3")).toEqual({ error: 'a distance in Å is missing after "within"' });
    expect(find("within 3 3")).toEqual({ error: '"of" is missing after "within 3"' });
    expect(find("bonded 3")).toEqual({ error: '"to" is missing after "bonded"' });
    expect(find("(O, H")).toEqual({ error: 'a ")" is missing' });
    expect(find("O)")).toEqual({ error: 'a ")" has no "(" before it' });
    expect(find("5-3")).toEqual({ error: '"5-3" runs backwards' });
    expect(find("2-9")).toEqual({ error: "2-9 is past the last atom (5)" });
    expect(find("1.5")).toEqual({ error: '"1.5" is not an atom\'s index' });
    expect(find("O; H")).toEqual({ error: '";" is not part of a query' });
  });
});
