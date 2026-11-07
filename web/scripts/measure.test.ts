/**
 * What two, three and four picked atoms measure: the numbers the Selection tab
 * prints, and the nearest image a periodic distance is also given through.
 */
import { describe, expect, it } from "vitest";
import { angle, dihedral, distance, formatMeasurement, measure, nearestImage } from "../src/lib/measure";
import type { LatticeDocument, Mat3, Vec3 } from "../src/types";

function lattice(matrix: Mat3): LatticeDocument {
  const [a, b, c] = matrix;
  const det =
    a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  const cof = (r: number, s: number) => {
    const m = matrix.filter((_, i) => i !== r).map((row) => row.filter((_, j) => j !== s));
    return ((r + s) % 2 ? -1 : 1) * (m[0][0] * m[1][1] - m[0][1] * m[1][0]);
  };
  const inverse = [0, 1, 2].map((i) => [0, 1, 2].map((j) => cof(j, i) / det)) as Mat3;
  return { matrix, inverse, lengths: [0, 0, 0], angles: [0, 0, 0], volume: Math.abs(det) };
}

const cubic = lattice([[12, 0, 0], [0, 12, 0], [0, 0, 12]]);
const none: LatticeDocument = { ...cubic, volume: 0 };

describe("measuring picked atoms", () => {
  it("gives a distance, an angle and a dihedral", () => {
    expect(distance([0, 0, 0], [3, 4, 0])).toBeCloseTo(5, 12);
    expect(angle([1, 0, 0], [0, 0, 0], [0, 1, 0])).toBeCloseTo(90, 12);
    expect(angle([1, 0, 0], [0, 0, 0], [-1, 1e-12, 0])).toBeCloseTo(180, 6);
    expect(angle([1, 0, 0], [0, 0, 0], [Math.cos(Math.PI / 3), Math.sin(Math.PI / 3), 0])).toBeCloseTo(60, 10);
  });

  it("signs a dihedral as IUPAC does, clockwise positive looking down the middle bond", () => {
    const a: Vec3 = [1, 0, 0];
    const b: Vec3 = [0, 0, 0];
    const c: Vec3 = [0, 0, 1];
    expect(dihedral(a, b, c, [1, 0, 1])).toBeCloseTo(0, 10);
    expect(dihedral(a, b, c, [-1, 0, 1])).toBeCloseTo(180, 10);
    // Looking from b to c, down +z, +x is to the right and +y is down, so d at
    // +y is a quarter turn clockwise from a.
    expect(dihedral(a, b, c, [0, 1, 1])).toBeCloseTo(90, 10);
    expect(dihedral(a, b, c, [0, -1, 1])).toBeCloseTo(-90, 10);
  });

  it("gives no number for points in a line", () => {
    expect(angle([0, 0, 0], [0, 0, 0], [1, 0, 0])).toBeNaN();
    expect(dihedral([0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0])).toBeNaN();
    expect(formatMeasurement({ kind: "angle", value: Number.NaN })).toBe("undefined (in a line)");
  });

  it("reports the nearest image only when it is shorter than the drawn distance", () => {
    const apart = measure([[1.25, 3, 9], [10.75, 3, 9]], cubic)!;
    expect(apart.value).toBeCloseTo(9.5, 12);
    expect(apart.nearest!.distance).toBeCloseTo(2.5, 12);
    expect(apart.nearest!.shift).toEqual([-1, 0, 0]);
    expect(measure([[1, 1, 1], [2, 1, 1]], cubic)!.nearest).toBeUndefined();
    expect(measure([[1.25, 3, 9], [10.75, 3, 9]], none)!.nearest).toBeUndefined();
    expect(formatMeasurement(apart)).toBe("9.500 Å");
    expect(formatMeasurement({ kind: "dihedral", value: -60 })).toBe("-60.00°");
  });

  it("finds the nearest image of a badly skewed cell, against every image near it", () => {
    const skewed = lattice([[10, 0, 0], [8.66, 5, 0], [3, 2, 9]]);
    let seed = 7;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let trial = 0; trial < 200; trial += 1) {
      const a: Vec3 = [random() * 20, random() * 10, random() * 9];
      const b: Vec3 = [random() * 20, random() * 10, random() * 9];
      let best = Infinity;
      for (let i = -4; i <= 4; i += 1) for (let j = -4; j <= 4; j += 1) for (let k = -4; k <= 4; k += 1) {
        const shift = [0, 1, 2].map((axis) => i * skewed.matrix[0][axis] + j * skewed.matrix[1][axis] + k * skewed.matrix[2][axis]);
        best = Math.min(best, distance(a, [b[0] + shift[0], b[1] + shift[1], b[2] + shift[2]]));
      }
      const found = nearestImage(a, b, skewed);
      expect(found.distance).toBeCloseTo(best, 9);
      const moved = [0, 1, 2].map((axis) =>
        b[axis] + found.shift[0] * skewed.matrix[0][axis] + found.shift[1] * skewed.matrix[1][axis] + found.shift[2] * skewed.matrix[2][axis]) as Vec3;
      expect(distance(a, moved)).toBeCloseTo(best, 9);
    }
  });

  it("measures nothing for one atom or five", () => {
    expect(measure([[0, 0, 0]], cubic)).toBeNull();
    expect(measure([[0, 0, 0], [1, 0, 0], [2, 1, 0], [3, 1, 1], [4, 0, 0]], cubic)).toBeNull();
  });
});
