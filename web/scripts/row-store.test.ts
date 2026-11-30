import { describe, expect, it } from "vitest";
import { ATOM_TEXELS, BOND_TEXELS } from "../src/viewer/gl/instances";
import { ATOM_INDEX_LIMIT, decodeTexel, encodeAtoms, encodeBonds, TupleSet } from "../src/viewer/gpu/row-store-encode";
import { cellOfSite, hilbertIndex, siteCellsOf, SORT_CELL, type SiteXyz } from "../src/viewer/gpu/row-store-cells";
import { blends } from "../src/viewer/gpu/positions-stage";

/** A tiny deterministic generator, so every run draws the same rows. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
}

const SITES = 500;
const random = generator(7);
const places = Float64Array.from({ length: SITES * 3 }, () => random() * 60);
const siteXyz: SiteXyz = (site, out) => { out.set(places.subarray(site * 3, site * 3 + 3)); return true; };
const cells = siteCellsOf(SITES, siteXyz);

/** Atom rows as `gl/instances.ts` writes them: a few elements' looks, a few lattice offsets, one exception row. */
function atomRows(count: number): Float32Array {
  const texels = new Float32Array(count * ATOM_TEXELS * 4);
  const looks = [[0.5, 0.2, 0.3, 0.9], [0.7, 1, 0, 0], [0.3, 0.9, 0.9, 0.9]];
  for (let row = 0; row < count; row += 1) {
    const at = row * ATOM_TEXELS * 4;
    texels.set([row % SITES, (row % 3) * 11.5, 0, -(row % 2) * 11.5], at);
    texels.set(looks[row % 3], at + 4);
    texels.set([1, row === 17 ? 0.5 : 0, 0, 0], at + 8);
  }
  return texels;
}

/** Bond rows: radius, alpha, offsets, lanes with guide sites on some, looks, trims and veil. */
function bondRows(count: number): Float32Array {
  const texels = new Float32Array(count * BOND_TEXELS * 4);
  for (let row = 0; row < count; row += 1) {
    const at = row * BOND_TEXELS * 4;
    const guided = row % 5 === 0;
    texels.set([row % SITES, (row * 7) % SITES, 0.12, 1, 0, row % 4 === 0 ? 11.5 : 0, 0, guided ? 0.1 : 0], at);
    texels.set([0, 0, 0, guided ? (row * 3) % SITES : -1, 0.5, 0.5, 0.5, 0, 0.9, 0.1, 0.1, 1], at + 8);
    texels.set([0, 0, guided ? 1 : 0, 0, 0.6, 0.6, row % 9 === 0 ? 0.3 : 0, 0], at + 20);
  }
  return texels;
}

/** Whether every store row decodes to its original row's texels, word for word. */
function decodesExactly(texels: Float32Array, encoded: NonNullable<ReturnType<typeof encodeAtoms>>, words: Uint32Array, texelsPerRow: number): boolean {
  const original = new Uint32Array(texels.buffer);
  const out = new Uint32Array(4);
  for (let row = 0; row < encoded.count; row += 1) {
    for (let t = 0; t < texelsPerRow; t += 1) {
      decodeTexel({ ...encoded, words }, row, t, out);
      const from = (encoded.order[row] * texelsPerRow + t) * 4;
      for (let k = 0; k < 4; k += 1) if (out[k] !== original[from + k]) return false;
    }
  }
  return true;
}

describe("row store encoding", () => {
  it("keeps each tuple once and finds it again after growing", () => {
    const set = new TupleSet(2, 4);
    const tuple = new Uint32Array(2);
    for (let at = 0; at < 1000; at += 1) { tuple.set([at % 300, 7]); set.add(tuple); }
    expect(set.count).toBe(300);
    tuple.set([299, 7]);
    expect(set.add(tuple)).toBe(299);
  });

  it("encodes atom rows compactly and decodes them bit for bit", () => {
    const texels = atomRows(3000);
    const encoded = encodeAtoms(texels, 3000, cells)!;
    expect(encoded.styles).toBe(4);
    expect(encoded.places).toBe(6);
    expect(new Set(encoded.order).size).toBe(3000);
    expect(encoded.words.byteLength).toBeLessThan(3000 * 8 + 1024);
    expect(decodesExactly(texels, encoded, encoded.words, ATOM_TEXELS)).toBe(true);
  });

  it("encodes bond rows, lanes and guides included, and decodes them bit for bit", () => {
    const texels = bondRows(2000);
    const encoded = encodeBonds(texels, 2000, cells);
    expect(encoded.words.byteLength).toBeLessThan(2000 * 16 + 64 * 1024);
    expect(decodesExactly(texels, encoded as never, encoded.words, BOND_TEXELS)).toBe(true);
  });

  it("numbers cells along a Hilbert curve and sorts rows by their site's cell", () => {
    const low = [0, 1, 2].map((axis) => Math.min(...Array.from({ length: SITES }, (_, row) => places[row * 3 + axis])));
    const cellOf = (site: number) => [0, 1, 2].map((axis) => Math.floor((Math.fround(places[site * 3 + axis]) - Math.fround(low[axis])) / SORT_CELL)).join(",");
    // Two sites share a cell number exactly when they share a cell.
    const named = new Map<number, string>();
    for (let site = 0; site < SITES; site += 1) {
      const key = cellOf(site);
      expect(named.get(cells.cellOf[site]) ?? key).toBe(key);
      named.set(cells.cellOf[site], key);
    }
    expect(new Set(named.values()).size).toBe(cells.cells);
    // Atom rows come out in cell order.
    const encoded = encodeAtoms(atomRows(2000), 2000, cells)!;
    const order = Array.from(encoded.order, (row) => cellOfSite(cells, row % SITES));
    expect(order.every((cell, at) => at === 0 || order[at - 1] <= cell)).toBe(true);
  });

it("visits every cell of an aligned cube once, each a face away from the one before", () => {
    const side = 8;
    const cellAt = new Map<number, number[]>();
    for (let x = 0; x < side; x += 1) for (let y = 0; y < side; y += 1) for (let z = 0; z < side; z += 1) cellAt.set(hilbertIndex(x, y, z), [x, y, z]);
    const indices = [...cellAt.keys()].sort((a, b) => a - b);
    expect(indices.length).toBe(side ** 3);
    expect(indices[indices.length - 1] - indices[0]).toBe(side ** 3 - 1);
    for (let at = 1; at < indices.length; at += 1) {
      const [a, b] = [cellAt.get(indices[at - 1])!, cellAt.get(indices[at])!];
      expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])).toBe(1);
    }
    expect(hilbertIndex(1023, 1023, 1023)).toBeLessThan(2 ** 30);
  });

  it("keeps the previous order while the rows name the same sites, and sorts again when they do not", () => {
    const texels = atomRows(1000);
    const first = encodeAtoms(texels, 1000, cells)!;
    texels[4] = 0.75;
    expect(encodeAtoms(texels, 1000, cells, first)!.order).toBe(first.order);
    texels[0] = 3;
    expect(encodeAtoms(texels, 1000, cells, first)!.order).not.toBe(first.order);
  });

  it("refuses atom rows whose styles outgrow sixteen bits", () => {
    const count = ATOM_INDEX_LIMIT + 1;
    const texels = new Float32Array(count * ATOM_TEXELS * 4);
    for (let row = 0; row < count; row += 1) texels[row * ATOM_TEXELS * 4 + 4] = row;
    expect(encodeAtoms(texels, count, null)).toBeNull();
  });

  it("blends only a group that tweens or follows a curve", () => {
    const uniforms = (curved: number, phase: number) => ({ curved: { value: curved }, phase: { value: phase } });
    expect(blends(uniforms(0, 0), [false, true, false, false])).toBe(false);
    expect(blends(uniforms(0, 0.5), [false, true, true, false])).toBe(true);
    expect(blends(uniforms(1, 0), [true, true, true, true])).toBe(true);
    expect(blends(uniforms(1, 0), [false, false, false, false])).toBe(false);
  });
});

describe("the cells' box", () => {
  it("holds the lowest and highest known place, kept for the size bin's judgement", () => {
    const low = [0, 1, 2].map((axis) => Math.min(...Array.from({ length: SITES }, (_, site) => Math.fround(places[site * 3 + axis]))));
    const high = [0, 1, 2].map((axis) => Math.max(...Array.from({ length: SITES }, (_, site) => Math.fround(places[site * 3 + axis]))));
    expect(Array.from(cells.box!)).toEqual([...low, ...high]);
  });
  it("carries the largest radius into the encoding", () => {
    const encoded = encodeAtoms(atomRows(2000), 2000, cells);
    expect(encoded?.radius).toBe(new Float32Array(encoded!.words.buffer, 16, 1)[0]);
  });
});
