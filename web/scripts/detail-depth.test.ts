import { expect, it, vi } from "vitest";
import { Object3D } from "three";
import { detailFor } from "../src/viewer/gl/detail";
import { positionsFor } from "../src/viewer/gl/positions";
import type { AtomRow } from "../src/viewer/rows";

it("reuses both depth directions and invalidates for positions and interpolation", () => {
  const xyz = Float32Array.from([0, 1, 2, 3, 5, 7, -4, -2, 9]);
  const positions = positionsFor(3); positions.hold(xyz);
  const detail = detailFor(xyz, positions, new Object3D());
  const rows: AtomRow[] = [0, 1, 2].map(site => ({ site, offset: [0, 0, 0], radius: .5, color: 0, alpha: 1 }));
  detail.group(1).atoms(rows, []);
  const read = vi.spyOn(positions, "siteAt");
  const direction = [.3, -.5, .7];
  const oracle = (d: number[]) => {
    const p = new Float64Array(3), depths = rows.map(row => { positions.siteAt(row.site, p); return d[0]*p[0] + d[1]*p[1] + d[2]*p[2]; });
    return { front: Math.max(...depths), back: Math.min(...depths) };
  };
  const range = (d: number[]) => detail.depthRange(d[0], d[1], d[2]);
  const opposite = direction.map(v => -v);
  expect(range(direction)).toEqual(oracle(direction));
  expect(range(opposite)).toEqual(oracle(opposite));
  read.mockClear();
  for (let n=0;n<5;n++) { range(direction); range(opposite); }
  expect(read).not.toHaveBeenCalled();
  for (const change of [
    () => positions.hold(Float32Array.from(xyz, x=>x+2)),
    () => { positions.reach(Float32Array.from(xyz,x=>x-5)); positions.mixAt(.4); },
    () => positions.mixAt(.8),
    () => { positions.flank("before", xyz); positions.flank("after", Float32Array.from(xyz,x=>x+20)); positions.curveAt([-.1,.6,.6,-.1]); },
  ]) {
    change(); read.mockClear(); range(direction); expect(read).toHaveBeenCalled();
    expect(range(direction)).toEqual(oracle(direction));
    expect(range(opposite)).toEqual(oracle(opposite));
  }
  // A different direction must not silently reuse the last range.
  read.mockClear(); range([1,0,0]); expect(read).toHaveBeenCalled();
  expect(range([1,0,0])).toEqual(oracle([1,0,0]));
  // A rebuilt detail owns a new cache even with the same position generation.
  const rebuilt = detailFor(xyz, positions, new Object3D());
  rebuilt.group(1).atoms([{ ...rows[0], offset: [10, -2, 5] }], []);
  const point = new Float64Array(3); positions.siteAt(0, point);
  const depth = direction[0] * point[0] + direction[1] * point[1] + direction[2] * point[2]
    + (direction[0] * 10 + direction[1] * -2 + direction[2] * 5);
  expect(rebuilt.depthRange(direction[0], direction[1], direction[2])).toEqual({ front: depth, back: depth });
  rebuilt.dispose(); detail.dispose(); positions.dispose();
});

it("measures from the brick boxes alone a range that holds the exact one, and reads no position", () => {
  const sites = 400;
  const xyz = Float32Array.from({ length: sites * 3 }, (_, at) => Math.sin(at * 12.9898) * 40);
  const positions = positionsFor(sites); positions.hold(xyz);
  const detail = detailFor(xyz, positions, new Object3D());
  const rows: AtomRow[] = Array.from({ length: sites }, (_, site) => ({ site, offset: [0, 0, 0], radius: .5, color: 0, alpha: 1 }));
  detail.group(1).atoms(rows, []);
  const read = vi.spyOn(positions, "siteAt");
  for (const d of [[.3, -.5, .7], [1, 0, 0], [-.6, .6, -.52]]) {
    read.mockClear();
    const boxes = detail.boxRange(d[0], d[1], d[2])!;
    expect(read).not.toHaveBeenCalled();
    const exact = detail.depthRange(d[0], d[1], d[2])!;
    expect(boxes.front).toBeGreaterThanOrEqual(exact.front - 1e-9);
    expect(boxes.back).toBeLessThanOrEqual(exact.back + 1e-9);
    expect(boxes.front - boxes.back).toBeLessThanOrEqual(80 * Math.sqrt(3) + 1e-6);
  }
  detail.dispose(); positions.dispose();
});
