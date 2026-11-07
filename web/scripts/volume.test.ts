import { describe, expect, it } from "vitest";
import type { VolumeDocument } from "../src/types";
import { cloudSteps, levelRank, outlineArrays, surfaceArrays, volumeModes, windowShifts, windowSpan } from "../src/viewer/volume";

const matrix = [[10, 0, 0], [2, 9, 0], [1, 1.5, 8]];

const block = (values: number[]) => {
  const bytes = new Uint8Array(new Float32Array(values).buffer);
  return { dtype: "f32" as const, shape: [values.length / 3, 3], chunks: [Buffer.from(bytes).toString("base64")] };
};
const cartesian = (f: number[]) => [0, 1, 2].map((axis) => f[0] * matrix[0][axis] + f[1] * matrix[1][axis] + f[2] * matrix[2][axis]);

/** A triangle in the cell's corner region and its normal, and dots spread through the cell. */
const dots = Array.from({ length: 40 }, (_, at) => [(at * 0.137) % 1, (at * 0.291) % 1, (at * 0.53) % 1]);
const triangle = [[0.05, 0.1, 0.2], [0.3, 0.1, 0.2], [0.05, 0.4, 0.25]];
const record: VolumeDocument = {
  version: 1,
  cell: matrix,
  dot: 0.06,
  cloud: { points: block(dots.flatMap(cartesian)), count: dots.length, source: "samples", of: dots.length },
  surfaces: [{ fraction: 0.1, value: 1, enclosed: 0.5, positions: block(triangle.flatMap(cartesian)), normals: block([0, 0, 1, 0, 0, 1, 0, 0, 1]) }],
};
describe("the density record as geometry (spec/rendering/volume-data.md)", () => {
  it("holds the modes its record can draw", () => {
    expect(volumeModes(record)).toEqual(["cloud", "surface", "contours"]);
    expect(volumeModes({ ...record, surfaces: undefined })).toEqual(["cloud"]);
  });

  it("covers a window with one copy an axis on a whole cell and two inside one", () => {
    expect(windowShifts([0, 0, 0])).toEqual([[0, 0, 0]]);
    expect(windowShifts([0.3, -1, 0])).toEqual([[0, -1, 0], [1, -1, 0]]);
    expect(windowShifts([0.3, -0.6, 0.15]).length).toBe(8);
    expect(windowShifts([-0.5, 0, 0])).toEqual([[-1, 0, 0], [0, 0, 0]]);
  });

  it("moves a span into the window by a whole cell, or widens it to the window where a face cuts it", () => {
    const near = (got: number[][], want: number[][]) => got.flat().forEach((value, at) => expect(value).toBeCloseTo(want.flat()[at], 12));
    near(windowSpan([0.2, 0.1, 0.1], [0.4, 0.3, 0.9], [0.5, 0, 0.5]), [[1.2, 0.1, 0.5], [1.4, 0.3, 1.5]]);
    near(windowSpan([0.6, 0, 0], [0.8, 1, 1], [-0.5, 0, 0]), [[-0.4, 0, 0], [-0.2, 1, 1]]);
  });

  it("ranks levels outermost 0 to innermost 1 whatever order they come in", () => {
    expect([0, 1, 2].map((at) => levelRank(at, [0.5, 0.1, 0.3]))).toEqual([1, 0, 0.5]);
    expect(levelRank(0, [0.4])).toBe(1);
  });

  it("keeps every triangle of the record, and outlines only edges two triangles share", () => {
    const surfaces = surfaceArrays(record);
    expect(surfaces.positions.length).toBe(9);
    expect(Array.from(surfaces.levels)).toEqual([1, 1, 1]);
    expect(outlineArrays(record, [[1, 0, 0], [0, 1, 0], [0, 0, 1]]).levels.length).toBe(0);
  });

  it("decodes the dots' sixteen-bit fractional coordinates", () => {
    const steps = new Uint16Array([0, 65535, 32768]);
    const packed = { dtype: "u16" as const, shape: [1, 3], chunks: [Buffer.from(new Uint8Array(steps.buffer)).toString("base64")] };
    expect(Array.from(cloudSteps({ ...record, cloud: { ...record.cloud, points: packed } }))).toEqual([0, 65535, 32768]);
  });
});
