import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeDocument, encodeDocument } from "../src/document/codec";
import { bondsOf } from "../src/document/bonds";
import { hasPieces, loadPieces } from "../src/document/pieces";
import { sitesOf } from "../src/document/sites";
import type { SceneDocument } from "../src/types";

/** `values` as Python lays a page out: little-endian, each value's first bytes, then its second bytes, and so on. */
function planed(values: Float32Array | Uint32Array | Uint8Array): Uint8Array {
  const bytes = new Uint8Array(values.buffer, values.byteOffset, values.byteLength);
  const width = values.BYTES_PER_ELEMENT;
  const out = new Uint8Array(bytes.length);
  for (let plane = 0; plane < width; plane += 1)
    for (let value = 0; value < values.length; value += 1) out[plane * values.length + value] = bytes[value * width + plane];
  return out;
}

const ROWS = 2;
const cartesian = Float32Array.from([0.1, 0.2, 0.3, -1.5, 2, 1e30, 4, 5, 6, 7.25, -8, 9, 1 / 3, 2 / 3, -0]);
const fractional = Float32Array.from(cartesian, (value) => value / 10);
const symbolOf = Uint8Array.from([0, 1, 0, 1, 1]);
const blocks = [symbolOf, cartesian, fractional];

/** The kernel: page `j` of block `k`, `ROWS` sites a page. */
function served(path: string): Uint8Array | null {
  const found = /scene\/(\d+)\/(\d+)$/.exec(path);
  if (!found) return null;
  const values = blocks[Number(found[1])];
  const perRow = values === symbolOf ? 1 : 3;
  const page = values.subarray(Number(found[2]) * ROWS * perRow, (Number(found[2]) + 1) * ROWS * perRow);
  return values === symbolOf ? page.slice() : planed(page);
}

function pagedScene(): Record<string, unknown> {
  return {
    version: 10,
    title: "",
    sites: {
      columns: 1,
      count: 5,
      symbols: ["Al", "O"],
      symbolOf: { dtype: "u8", shape: [5], piece: 0 },
      cartesian: { dtype: "f32", shape: [5, 3], piece: 1, planes: true },
      fractional: { dtype: "f32", shape: [5, 3], piece: 2, planes: true },
    },
    crossBonds: [],
    pieces: { token: "t0", urls: ["http://kernel/frames"], rows: ROWS, pages: 9, bytes: 125 },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("a scene whose columns come beside the page", () => {
  it("fetches every page and reads the values Python held, in the column's own type", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      const bytes = served(url);
      return bytes ? new Response(bytes) : new Response(null, { status: 404 });
    });
    const document = pagedScene();
    expect(hasPieces(document)).toBe(true);
    await loadPieces(document as Parameters<typeof loadPieces>[0]);
    expect(asked.length).toBe(9);
    expect(asked.every((url) => url.startsWith("http://kernel/frames/t0/scene/"))).toBe(true);
    expect(hasPieces(document)).toBe(false);
    const sites = sitesOf(decodeDocument(document as unknown as SceneDocument));
    expect(sites.symbols()).toEqual(["Al", "O", "Al", "O", "O"]);
    for (let site = 0; site < 5; site += 1) {
      expect(sites.cartesian(site)).toEqual(Array.from(cartesian.subarray(3 * site, 3 * site + 3)));
      expect(sites.fractional(site)).toEqual(Array.from(fractional.subarray(3 * site, 3 * site + 3)));
    }
    expect(Object.is(sites.cartesian(4)[2], -0)).toBe(true);
  });

  it("refuses a page that does not come, or comes short, by its column", async () => {
    vi.stubGlobal("fetch", async (url: string) => (url.endsWith("scene/1/2") ? new Response(null, { status: 404 }) : new Response(served(url))));
    await expect(loadPieces(pagedScene() as Parameters<typeof loadPieces>[0])).rejects.toThrow(/page 2 of column 1/);
    vi.stubGlobal("fetch", async (url: string) => new Response(url.endsWith("scene/2/0") ? new Uint8Array(4) : served(url)));
    await expect(loadPieces(pagedScene() as Parameters<typeof loadPieces>[0])).rejects.toThrow(/column 2 holds 4 bytes/);
  });

  it("leaves a block it never fetched refused when the document is read", () => {
    expect(() => decodeDocument(pagedScene() as unknown as SceneDocument)).toThrow(/fetched beside the page/);
  });
});

describe("cross bonds as columns", () => {
  it("read as the records they were, after the cell's bonds, and pack back the same", () => {
    const records = [
      { start: 0, end: 1, length: 1.9, strain: 0.25, order: 2, image: [1, 0, -1] },
      { start: 1, end: 1, length: 2.5, strain: -0.5, image: [0, 0, 1] },
    ];
    const table = {
      count: 2,
      ends: Uint32Array.from([0, 1, 1, 1]),
      length: Float64Array.from([1.9, 2.5]),
      strain: Float64Array.from([0.25, -0.5]),
      order: Uint8Array.from([2, 0]),
      image: Int32Array.from([1, 0, -1, 0, 0, 1]),
    };
    const cell = { bonds: [{ start: 0, end: 1, length: 1, strain: 0 }] };
    const fromTable = bondsOf({ ...cell, crossBonds: table });
    const fromRecords = bondsOf({ ...cell, crossBonds: records as SceneDocument["crossBonds"] });
    expect(fromTable.length).toBe(3);
    for (let bond = 0; bond < 3; bond += 1)
      for (const read of ["start", "end", "strain", "order", "image"] as const) expect(fromTable[read](bond)).toEqual(fromRecords[read](bond));
    const sites = { count: 2, symbols: ["Al"], symbolOf: Uint8Array.from([0, 0]), cartesian: new Float64Array(6), fractional: new Float64Array(6) };
    const metalSites = Uint32Array.from([1, 0]);
    const again = decodeDocument(JSON.parse(JSON.stringify(encodeDocument({ version: 10, title: "", sites, crossBonds: table, metalSites } as unknown as SceneDocument))));
    expect(again.crossBonds).toEqual(table);
    expect(again.metalSites).toEqual(metalSites);
  });
});
