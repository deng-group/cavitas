import { describe, expect, it } from "vitest";
import { fieldPyramid, fieldPyramidTo, pyramidShapes } from "../src/viewer/field-pyramid";
import { fieldLevel, projectedVoxel } from "../src/viewer/field-projection";
import { BufferGeometry, Mesh, ShaderMaterial, Matrix3, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { finestFieldPicture } from "../src/viewer/field-detail";
import { densityPyramid } from "../src/viewer/gpu/density-pyramid";
import type { VolumeDocument } from "../src/types";
import { scalarRanges, scalarSpans } from "../src/viewer/gpu/density-ranges";

describe("periodic prepared field pyramid", () => {
  it("borrows the finest level, averages boxes and builds only once", () => {
    const data = new Float32Array([0, 2, 4, 6, 8, 10, 12, 14]);
    const levels = fieldPyramid(data, [2, 2, 2], "scalar");
    expect(levels[0].data).toBe(data);
    expect([...levels[1].data]).toEqual([7]);
    expect(fieldPyramid(data, [2, 2, 2], "scalar")).toBe(levels);
    expect(levels.map(l => l.data.byteLength)).toEqual([32, 4]);
  });
  it("builds only the levels asked for, reads every shape from the finest alone, and extends the same levels later", () => {
    const data = Uint8Array.from({ length: 9 * 5 * 3 * 4 }, (_, i) => (i * 37) % 251);
    const some = fieldPyramidTo(data, [9, 5, 3], "region", 1);
    expect(some.length).toBe(2);
    expect(pyramidShapes([9, 5, 3])).toEqual([[9, 5, 3], [5, 3, 2], [3, 2, 1], [2, 1, 1], [1, 1, 1]]);
    const all = fieldPyramid(data, [9, 5, 3], "region");
    expect(all.map(l => [...l.size])).toEqual(pyramidShapes([9, 5, 3]).map(s => [...s]));
    expect(all[1]).toBe(some[1]);
    const fresh = Uint8Array.from(data);
    expect(fieldPyramid(fresh, [9, 5, 3], "region").map(l => [...l.data])).toEqual(all.map(l => [...l.data]));
  });
  it("wraps the last odd pair without duplicating singleton axes", () => {
    const levels = fieldPyramid(new Float32Array([0, 2, 8]), [3, 1, 1], "scalar");
    expect(levels.map(l => [...l.size])).toEqual([[3, 1, 1], [2, 1, 1], [1, 1, 1]]);
    expect([...levels[1].data]).toEqual([1, 4]);
    expect([...levels[2].data]).toEqual([2.5]);
  });
  it("votes region numbers including empty, breaking ties toward the larger number", () => {
    const data = new Uint8Array([
      100, 0, 20, 255, 200, 3, 30, 255,
      100, 3, 20, 255, 200, 0, 30, 255,
    ]);
    const levels = fieldPyramid(data, [2, 2, 1], "region");
    expect([...levels[1].data]).toEqual([150, 3, 25, 255]);
  });
  it("averages each already smoothed temporal channel independently", () => {
    const data = new Uint8Array([0, 20, 40, 80, 1, 40, 80, 160]);
    expect([...fieldPyramid(data, [2, 1, 1], "curve")[1].data]).toEqual([1, 30, 60, 120]);
  });
  it("refuses malformed fields instead of truncating their pyramid", () => {
    expect(() => fieldPyramid(new Float32Array(3), [2, 2, 2], "scalar")).toThrow(/dimensions/);
    expect(() => fieldPyramid(new Float32Array(0), [0, 1, 1], "scalar")).toThrow(/dimensions/);
  });
  it("preserves scalar sample locations and builds exact ranges per density level", () => {
    const values = new Float32Array([0, 2, 4, 6]);
    const record = { grid: [4, 1, 1], origin: [.1, .2, .3], field: { dtype: "f32", shape: [4], values } } as unknown as VolumeDocument;
    const levels = densityPyramid(record);
    expect(levels.map(l => l.origin)).toEqual([[.1, .2, .3], [.225, .2, .3], [.475, .2, .3]]);
    expect([...levels[1].data]).toEqual([1, 5]);
    expect([...levels[1].ranges.voxels]).toEqual([1, 5, 1, 5]);
    expect(densityPyramid(record)).toBe(levels);
    expect([...values]).toEqual([0, 2, 4, 6]);
  });
  it("bounds scalar crossings from periodic corner ranges, including origins and empty levels", () => {
    const shape = [4, 1, 1], ranges = scalarRanges(new Float32Array([0, 1, 0, 0]), shape);
    const [low, high] = scalarSpans(ranges, shape, [.1, .2, .3], [.5])[0];
    expect(low[0]).toBeCloseTo(.1 - 2e-5); expect(high[0]).toBeCloseTo(.6 + 2e-5);
    expect(low.slice(1)).toEqual([0, 0]); expect(high.slice(1)).toEqual([1, 1]);
    expect(scalarSpans(ranges, shape, [0, 0, 0], [2])).toEqual([[[0, 0, 0], [0, 0, 0]]]);
    const seam = scalarRanges(new Float32Array([1, 0, 0, 0]), shape);
    expect(scalarSpans(seam, shape, [.1, 0, 0], [.5])[0]).toEqual([[0, 0, 0], [1, 1, 1]]);
  });
  it("keeps a pane's capture scope through async work and restores it after failure", async () => {
    const camera = new PerspectiveCamera();
    await expect(finestFieldPicture(camera, async () => {
      expect(camera.userData.finestFields).toBe(true);
      await Promise.resolve();
      expect(camera.userData.finestFields).toBe(true);
      throw Error("picture failed");
    })).rejects.toThrow("picture failed");
    expect(camera.userData.finestFields).toBeUndefined();
  });
  it("keeps overlapping captures exact until both finish, including multi-material meshes", async () => {
    const camera = new PerspectiveCamera(), material = new ShaderMaterial();
    material.userData.region = true;
    const subject = new Mesh(new BufferGeometry(), [new ShaderMaterial(), material]);
    let first!: () => void, second!: () => void;
    const a = finestFieldPicture(camera, () => new Promise<void>(ok => { first = ok; }), subject);
    const b = finestFieldPicture(camera, () => new Promise<void>(ok => { second = ok; }), subject);
    first(); await a;
    expect(camera.userData.finestFields).toBe(true);
    expect(material.userData.finestFields).toBe(true);
    second(); await b;
    expect(camera.userData.finestFields).toBeUndefined();
    expect(material.userData.finestFields).toBeUndefined();
  });
});

describe("conservative projected voxel diameter", () => {
  it("stops at the first level reaching a device pixel and forces finest for pictures", () => {
    const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 100);
    const args = [new Matrix3(), new Matrix4().makeTranslation(0, 0, -5), camera.projectionMatrix, 20, 20, [0, 0, 0], [1, 1, 1]] as const;
    const sizes = [[100, 100, 100], [50, 50, 50], [25, 25, 25], [13, 13, 13], [7, 7, 7]] as const;
    expect(fieldLevel(sizes, ...args)).toBe(3);
    expect(fieldLevel(sizes, ...args, true)).toBe(0);
    expect(fieldLevel([[40, 40, 40], [20, 20, 20], [10, 10, 10]], ...args)).toBe(1);
    expect(fieldLevel([[20, 20, 20], [10, 10, 10]], ...args)).toBe(0);
  });
  it("uses device pixels and includes all voxel axes under orthographic projection", () => {
    const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 100);
    const model = new Matrix4().makeTranslation(0, 0, -5);
    expect(projectedVoxel([100, 100, 100], new Matrix3(), model, camera.projectionMatrix, 200, 200, [0, 0, 0], [1, 1, 1])).toBeCloseTo(2);
  });
  it("bounds every projected voxel diagonal through an off-axis perspective block", () => {
    const camera = new PerspectiveCamera(40, 1.5, .1, 100);
    const model = new Matrix4().makeRotationY(.4).setPosition(2, -1, -6);
    const inverse = new Matrix3().set(1, -.4, .1, 0, 1, .3, 0, 0, 1);
    const transform = new Matrix4().multiplyMatrices(camera.projectionMatrix, model).multiply(new Matrix4().setFromMatrix3(inverse).invert());
    const bound = projectedVoxel([50, 60, 70], inverse, model, camera.projectionMatrix, 900, 600, [0, 0, 0], [2, 2, 2]);
    for (let i = 0; i < 10; i++) for (let bits = 0; bits < 8; bits++) {
      const a = new Vector3(i / 5, 1, .7), b = a.clone();
      b.x += (bits & 1 ? 1 : -1) / 50; b.y += (bits & 2 ? 1 : -1) / 60; b.z += (bits & 4 ? 1 : -1) / 70;
      a.applyMatrix4(transform); b.applyMatrix4(transform);
      expect(Math.hypot((a.x - b.x) * 450, (a.y - b.y) * 300)).toBeLessThanOrEqual(bound);
    }
  });
  it("retains exact detail for a block intersecting the eye", () => {
    const camera = new PerspectiveCamera();
    expect(projectedVoxel([100, 100, 100], new Matrix3(), new Matrix4(), camera.projectionMatrix, 200, 200, [-1, -1, -1], [1, 1, 1])).toBe(Infinity);
  });
});
