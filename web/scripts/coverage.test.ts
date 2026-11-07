import { describe, expect, it } from "vitest";
import { Object3D, type DataTexture } from "three";
import { coverageMaterial, coverageOf, showCoverage } from "../src/viewer/gl/coverage";
import type { AtomRow } from "../src/viewer/rows";

const atom = (site: number, radius: number): AtomRow => ({ site, offset: [0, 0, 0], radius, color: 0xff0d0d, alpha: 1 });

describe("the coverage pass's rows", () => {
  const rows = [atom(0, 0.3), atom(1, 0.6), atom(2, 0.3), atom(3, 0.15)];
  const build = () => {
    const material = coverageMaterial({}, false);
    const points = coverageOf(rows, material);
    const root = new Object3D();
    root.add(points);
    return { material, points, root };
  };

  it("are listed largest radius first, in scene order within a radius", () => {
    const { material } = build();
    const list = (material.uniforms.rowList.value as DataTexture).image.data as Float32Array;
    expect(Array.from(list.subarray(0, 4))).toEqual([1, 0, 2, 3]);
    expect(material.uniforms.listed.value).toBe(1);
  });

  it("draw only the tail that can be under the size rule", () => {
    const { points, root } = build();
    // At 1 px/Å the rule is half an angstrom: the 0.3 and 0.15 Å atoms.
    expect(showCoverage(root, 1)).toBe(1);
    expect(points.geometry.drawRange).toMatchObject({ start: 1, count: 3 });
    // At 2 px/Å only the 0.15 Å atom.
    showCoverage(root, 2);
    expect(points.geometry.drawRange).toMatchObject({ start: 3, count: 1 });
  });

  it("leave the mesh out when every atom is drawn as an atom, and draw every row when the scale is unknown", () => {
    const { points, root } = build();
    expect(showCoverage(root, 10)).toBe(0);
    expect(points.visible).toBe(false);
    expect(showCoverage(root, 0)).toBe(1);
    expect(points.geometry.drawRange).toMatchObject({ start: 0, count: 4 });
  });

  it("stay blended and write their depth whatever the group's opacity asks", () => {
    const { material } = build();
    material.transparent = false;
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(true);
  });
});
