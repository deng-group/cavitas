import { describe, expect, it } from "vitest";
import { Matrix4 } from "three";
import { farAtomsSmall, inverseColumns } from "../src/viewer/gpu/near-rows";

const cube = [[10, 0, 0], [0, 10, 0], [0, 0, 10]];

describe("the copies' rows near home", () => {
  it("places a point in fractional coordinates by the columns the listing pass reads", () => {
    const lattice = [[10, 0, 0], [5, 8, 0], [0, 0, 12]];
    const columns = inverseColumns(lattice);
    const point = [2 * 10 + 1 * 5, 1 * 8, -1 * 12];
    const fractional = [0, 1, 2].map((row) => columns[row] * point[0] + columns[4 + row] * point[1] + columns[8 + row] * point[2]);
    expect(fractional.map((value) => Number(value.toFixed(6)))).toEqual([2, 1, -1]);
  });

  it("calls far atoms small only where the nearest far point draws them under a pixel and a half", () => {
    const projection = new Matrix4().makePerspective(-1, 1, 1, -1, 1, 1000);
    const away = (distance: number) => new Matrix4().makeTranslation(0, 0, -distance);
    expect(farAtomsSmall(1, [-10, -10, -10], [11, 11, 11], cube, away(2000), projection, 600)).toBe(true);
    expect(farAtomsSmall(1, [-10, -10, -10], [11, 11, 11], cube, away(150), projection, 600)).toBe(false);
    expect(farAtomsSmall(1, [-10, -10, -10], [11, 11, 11], cube, away(0), projection, 600)).toBe(false);
  });
});
