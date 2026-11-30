import { describe, expect, it } from "vitest";
import { ATOM_TEXELS, BOND_TEXELS } from "../src/viewer/gl/instances";
import { encodeAtoms, encodeBonds } from "../src/viewer/gpu/row-store-encode";
import { siteCellsOf, type SiteXyz } from "../src/viewer/gpu/row-store-cells";
import { rowsFromStore } from "../src/viewer/gpu/row-store-restore";

const SITES = 300;
const places = Float64Array.from({ length: SITES * 3 }, (_, at) => ((at * 7919) % 613) / 10);
const siteXyz: SiteXyz = (site, out) => { out.set(places.subarray(site * 3, site * 3 + 3)); return true; };
const cells = siteCellsOf(SITES, siteXyz);

/** Rows as `gl/instances.ts` writes them, in an array of the texture's size with zeros past the last row. */
function atomTexels(count: number, length: number): Float32Array {
  const texels = new Float32Array(length);
  for (let row = 0; row < count; row += 1) {
    const at = row * ATOM_TEXELS * 4;
    texels.set([(row * 13) % SITES, (row % 3) * 11.5, 0, -(row % 2) * 11.5, 0.4 + (row % 4) * 0.1, 0.2, 0.3, 0.9, 1, row === 5 ? 0.5 : 0, 0, 0], at);
  }
  return texels;
}

function bondTexels(count: number, length: number): Float32Array {
  const texels = new Float32Array(length);
  for (let row = 0; row < count; row += 1) {
    const at = row * BOND_TEXELS * 4;
    texels.set([row % SITES, (row * 7) % SITES, 0.12, 1, 0, row % 4 === 0 ? 11.5 : 0, 0, row % 5 === 0 ? 0.1 : 0], at);
    texels.set([0, 0, 0, row % 5 === 0 ? (row * 3) % SITES : -1, 0.5, 0.5, 0.5, 0, 0.9, 0.1, 0.1, 1], at + 8);
    texels.set([0, 0, row % 5 === 0 ? 1 : 0, 0, 0.6, 0.6, row % 9 === 0 ? 0.3 : 0, 0], at + 20);
  }
  return texels;
}

const sameBits = (a: Float32Array, b: Float32Array) => a.length === b.length && new Uint32Array(a.buffer).every((word, at) => word === new Uint32Array(b.buffer)[at]);

describe("rows given back from the row store", () => {
  it("equal the atom rows let go, bit for bit, padding included", () => {
    const original = atomTexels(1000, 2048 * 2 * 4);
    const encoded = encodeAtoms(original, 1000, cells, null)!;
    expect(sameBits(rowsFromStore(encoded, encoded.words, original.length), original)).toBe(true);
  });

  it("equal the bond rows let go, bit for bit", () => {
    const original = bondTexels(700, 2048 * 3 * 4);
    const encoded = encodeBonds(original, 700, cells, null)!;
    expect(sameBits(rowsFromStore(encoded, encoded.words, original.length), original)).toBe(true);
  });
});
