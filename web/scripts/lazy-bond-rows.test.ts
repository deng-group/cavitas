import { describe, expect, it } from "vitest";
import type { DataTexture } from "three";
import { cylinderMaterial } from "../src/viewer/gl/imposters";
import { BOND_TEXELS, bondMesh, bondTexels, dropRows } from "../src/viewer/gl/instances";
import { preparationOf } from "../src/viewer/gl/prepared-rows";
import type { BondRow } from "../src/viewer/rows";

/**
 * A bond group's row texture is filled the first time anything reads it (`gl/instances.ts` `lazyRowTexture`): a far view
 * that never draws the bonds never makes their texels, and the texels made on reading are those made at once.
 */
const bonds = (): BondRow[] => Array.from({ length: 5 }, (_, at) => ({
  start: at, end: at + 1, offset: [0, 0, 0] as const, endOffset: [1, 0, 0] as const, radius: 0.1 + at / 100,
  alpha: 1, startColor: 0x102030, endColor: 0x405060,
}) as unknown as BondRow);

const textureOf = (rows: BondRow[]) => {
  const material = cylinderMaterial();
  bondMesh(rows, material);
  return material.uniforms.instanceRows.value as DataTexture;
};

describe("a bond group's row texture", () => {
  it("makes no texels until they are read, then the texels of the rows, kept", () => {
    const texture = textureOf(bonds());
    const image = texture.image as { data: Float32Array; width: number; height: number };
    expect(Object.getOwnPropertyDescriptor(image, "data")?.get).toBeDefined();
    expect(image.width * image.height).toBeGreaterThanOrEqual(5 * BOND_TEXELS);
    const data = image.data;
    expect(data.length).toBe(image.width * image.height * 4);
    expect(Array.from(data.slice(0, 4))).toEqual([0, 1, Math.fround(0.1), 1]);
    expect(Object.getOwnPropertyDescriptor(image, "data")?.get).toBeUndefined();
    expect(image.data).toBe(data);
  });

  it("takes an array written over it before it is read, as letting rows go does", () => {
    const texture = textureOf(bonds());
    const empty = new Float32Array(0);
    (texture.image as { data: Float32Array }).data = empty;
    expect((texture.image as { data: Float32Array }).data).toBe(empty);
  });

  it("keeps no copy of them once the card holds them, and makes them again for a mesh built later", () => {
    const rows = bonds(), texture = textureOf(rows), data = texture.image.data as Float32Array;
    dropRows(texture);
    expect(texture.image.data).toHaveLength(0);
    expect(preparationOf(rows).texels).toBeUndefined();
    expect(bondTexels(rows)).toEqual(data);
  });
});
