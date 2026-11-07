/**
 * The picked atoms as the Selection tab's Copy writes them, for a reader who
 * cannot see the screen. The text is the one `docs/selection.md` shows.
 */
import { describe, expect, it } from "vitest";
import { describeAtoms } from "../src/lib/describe-atoms";
import type { SceneDocument, Vec3 } from "../src/types";

const positions: Vec3[] = [[6, 6, 6], [6.96, 6, 6.2], [5.7, 6.9, 5.6], [1.25, 3, 9], [10.75, 3, 9]];
const document = {
  lattice: {
    matrix: [[12, 0, 0], [0, 12, 0], [0, 0, 12]],
    inverse: [[1 / 12, 0, 0], [0, 1 / 12, 0], [0, 0, 1 / 12]],
    lengths: [12, 12, 12],
    angles: [90, 90, 90],
    volume: 1728,
  },
  sites: positions.map((cartesian, at) => ({ symbol: ["O", "H", "H", "Ne", "Ne"][at], cartesian, fractional: [0, 0, 0] })),
  guestIndices: [0, 1, 2],
  bonds: [{ start: 0, end: 1, length: 0.98, strain: 0 }, { start: 0, end: 2, length: 1.03, strain: 0 }],
  crossBonds: [],
} as unknown as SceneDocument;

const at = (site: number) => ({ site, image: [0, 0, 0] as [number, number, number], at: positions[site] });

describe("the picked atoms as text", () => {
  it("names each atom by index, element, kind, place and bonds, then what they measure and the indices", () => {
    expect(describeAtoms({ document, atoms: [at(1), at(0), at(2)], title: "water" })).toBe(
      [
        '3 atoms selected in "water", in the order picked.',
        "#n is the site index: 0-based, in the order of the structure file. Positions in Å.",
        "",
        "#1 H (guest) at 6.960 6.000 6.200, fractional 0.5800 0.5000 0.5167; bonded to #0 O",
        "#0 O (guest) at 6.000 6.000 6.000, fractional 0.5000 0.5000 0.5000; bonded to #1 H, #2 H",
        "#2 H (guest) at 5.700 6.900 5.600, fractional 0.4750 0.5750 0.4667; bonded to #0 O",
        "",
        "Angle #1–#0–#2: 111.38°",
        "",
        "sites = [1, 0, 2]",
      ].join("\n"),
    );
  });

  it("says which cell a copy is in, and gives a distance both ways round the cell", () => {
    const copy = { site: 4, image: [-1, 0, 0] as [number, number, number], at: [-1.25, 3, 9] as Vec3 };
    const text = describeAtoms({ document, atoms: [at(3), at(4)], frame: { index: 2, count: 5 } });
    expect(text.split("\n")[0]).toBe("2 atoms selected on frame 2 of 5 (0-based), in the order picked.");
    expect(text).toContain("#3 Ne (framework) at 1.250 3.000 9.000, fractional 0.1042 0.2500 0.7500; no bonds");
    expect(text).toContain("Distance #3–#4: 9.500 Å as drawn; 2.500 Å through the nearest image");
    expect(describeAtoms({ document, atoms: [at(3), copy] })).toContain("#4 Ne (framework, cell -1 0 0) at -1.250 3.000 9.000");
    expect(describeAtoms({ document, atoms: [at(3), copy] })).toContain("Distance #3–#4: 2.500 Å");
  });

  it("lists a site once in the Python list, however many of its copies were picked", () => {
    const copy = { site: 3, image: [1, 0, 0] as [number, number, number], at: [13.25, 3, 9] as Vec3 };
    expect(describeAtoms({ document, atoms: [at(3), copy, at(4)] }).endsWith("sites = [3, 4]")).toBe(true);
  });
});
