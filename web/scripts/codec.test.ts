import { describe, expect, it } from "vitest";
import { decodeDocument, encodeDocument } from "../src/document/codec";
import { bondsOf } from "../src/document/bonds";
import { envelopeOf } from "../src/document/context";
import { polyhedraOf, type Polyhedra } from "../src/document/polyhedra";
import { sitesOf } from "../src/document/sites";
import { drawnCells } from "../src/lib/cells";
import { DEFAULT_SETTINGS } from "../src/state/defaults";
import type { PolyhedronTable, SceneDocument } from "../src/types";
import { hullMeshes } from "../src/viewer/shapes";

/** Written by `cavitas/studio/document_codec.py`: the same sites, bonds and periodic context as records and as packed columns. */
const FIXTURE = {"records": {"sites": [{"symbol": "Al", "cartesian": [0.1, 0.2, 0.30000000000000004], "fractional": [-0.0, 5e-324, 1.0]}, {"symbol": "O", "cartesian": [-1.5, 2.0, 1e+300], "fractional": [0.5, -0.25, 0.75]}, {"symbol": "Al", "cartesian": [4.0, 5.0, 6.0], "fractional": [0.4, 0.5, 0.6]}], "bonds": [{"start": 0, "end": 1, "length": 1.9, "strain": -0.01, "order": 2}, {"start": 1, "end": 2, "length": 2.0000000000000004, "strain": 0.0}], "periodicContext": {"id": "run", "index": 0, "tracks": [2, 0, 1], "fractionalLow": [[-0.0, 5e-324, 0.1], [0.5, -0.25, 0.75], [0.4, 0.5, 0.30000000000000004]], "fractionalHigh": [[1.0, 1e-300, 0.2], [0.6, -0.125, 0.875], [0.45, 0.55, 0.65]], "low": [[0.1, 0.2, 0.30000000000000004], [-1.5, 2.0, 1e+300], [4.0, 5.0, 6.0]], "high": [[0.15, -0.0, 0.35], [-1.25, 2.5, 1e+300], [4.5, 5.5, 6.5]], "units": [[0, 1]], "required": [{"site": 1, "image": [0, 0, 1]}], "incoming": null}}, "packed": {"sites": {"columns": 1, "count": 3, "symbols": ["Al", "O"], "symbolOf": {"dtype": "u8", "shape": [3], "chunks": ["AAEA"]}, "cartesian": {"dtype": "f64", "shape": [3, 3], "chunks": ["mpo0AACcAAAAmZkzAAB1AAAAmZkzAAAAAAAAmZkzAACIAAAAmZkzAAA8AAAAmZkzAADkAAAAucnT+AA3EBQYPz8/v0B+QEBA"], "planes": true}, "fractional": {"dtype": "f64", "shape": [3, 3], "chunks": ["AAEAAAAAmgAzAAAAAAAAmQAzAAAAAAAAmQAzAAAAAAAAmQAzAAAAAAAAmQAzAAAAAAAAmQAzAADw4NDo2eDjgAA/P78/Pz8/"], "planes": true}}, "bonds": {"columns": 1, "count": 2, "ends": {"dtype": "u32", "shape": [2, 2], "chunks": ["AAEBAgAAAAAAAAAAAAAAAA=="], "planes": true}, "length": {"dtype": "f64", "shape": [2], "chunks": ["ZgFmAGYAZgBmAGYA/gA/QA=="], "planes": true}, "strain": {"dtype": "f64", "shape": [2], "chunks": ["ewAUAK4ARwDhAHoAhAC/AA=="], "planes": true}, "order": {"dtype": "u8", "shape": [2], "chunks": ["AgA="]}}, "periodicContext": {"id": "run", "index": 0, "tracks": {"dtype": "u32", "shape": [3], "chunks": ["AgABAAAAAAAAAAAA"], "planes": true}, "fractionalLow": {"dtype": "f64", "shape": [3, 3], "chunks": ["AAGaAAAAmgA0AACZAAAAmQAzAACZAAAAmQAzAACZAAAAmQAzAACZAAAAmQAzAACZAAAAmQAzAAC54NDo2eDTgAA/P78/Pz8/"], "planes": true}, "fractionalHigh": {"dtype": "f64", "shape": [3, 3], "chunks": ["AFmaMwAAzZrNAPOZMwAAzJnMAPiZMwAAzJnMAMKZMwAAzJnMAB+ZMwAAzJnMAG6ZMwAAzJnM8KXJ48Ds3OHkPwE/P78/Pz8/"], "planes": true}, "low": "sites.cartesian", "high": {"dtype": "f64", "shape": [3, 3], "chunks": ["MwBmAACcAAAAMwBmAAB1AAAAMwBmAAAAAAAAMwBmAACIAAAAMwBmAAA8AAAAMwBmAADkAAAAwwDW9AQ3EhYaP4A/v0B+QEBA"], "planes": true}, "units": [[0, 1]], "required": [{"site": 1, "image": [0, 0, 1]}], "incoming": null, "columns": 1, "count": 3}}, "unplaned": {"sites": {"columns": 1, "count": 3, "symbols": ["Al", "O"], "symbolOf": {"dtype": "u8", "shape": [3], "chunks": ["AAEA"]}, "cartesian": {"dtype": "f64", "shape": [3, 3], "chunks": ["mpmZmZmZuT+amZmZmZnJPzQzMzMzM9M/AAAAAAAA+L8AAAAAAAAAQJx1AIg85Dd+AAAAAAAAEEAAAAAAAAAUQAAAAAAAABhA"]}, "fractional": {"dtype": "f64", "shape": [3, 3], "chunks": ["AAAAAAAAAIABAAAAAAAAAAAAAAAAAPA/AAAAAAAA4D8AAAAAAADQvwAAAAAAAOg/mpmZmZmZ2T8AAAAAAADgPzMzMzMzM+M/"]}}, "bonds": {"columns": 1, "count": 2, "ends": {"dtype": "u32", "shape": [2, 2], "chunks": ["AAAAAAEAAAABAAAAAgAAAA=="]}, "length": {"dtype": "f64", "shape": [2], "chunks": ["ZmZmZmZm/j8BAAAAAAAAQA=="]}, "strain": {"dtype": "f64", "shape": [2], "chunks": ["exSuR+F6hL8AAAAAAAAAAA=="]}, "order": {"dtype": "u8", "shape": [2], "chunks": ["AgA="]}}, "periodicContext": {"id": "run", "index": 0, "tracks": {"dtype": "u32", "shape": [3], "chunks": ["AgAAAAAAAAABAAAA"]}, "fractionalLow": {"dtype": "f64", "shape": [3, 3], "chunks": ["AAAAAAAAAIABAAAAAAAAAJqZmZmZmbk/AAAAAAAA4D8AAAAAAADQvwAAAAAAAOg/mpmZmZmZ2T8AAAAAAADgPzQzMzMzM9M/"]}, "fractionalHigh": {"dtype": "f64", "shape": [3, 3], "chunks": ["AAAAAAAA8D9Z8/jCH26lAZqZmZmZmck/MzMzMzMz4z8AAAAAAADAvwAAAAAAAOw/zczMzMzM3D+amZmZmZnhP83MzMzMzOQ/"]}, "low": "sites.cartesian", "high": {"dtype": "f64", "shape": [3, 3], "chunks": ["MzMzMzMzwz8AAAAAAAAAgGZmZmZmZtY/AAAAAAAA9L8AAAAAAAAEQJx1AIg85Dd+AAAAAAAAEkAAAAAAAAAWQAAAAAAAABpA"]}, "units": [[0, 1]], "required": [{"site": 1, "image": [0, 0, 1]}], "incoming": null, "columns": 1, "count": 3}}, "display": {"sites": {"columns": 1, "count": 3, "symbols": ["Al", "O"], "symbolOf": {"dtype": "u8", "shape": [3], "chunks": ["AAEA"]}, "cartesian": {"dtype": "f32", "shape": [3, 3], "chunks": ["zc2aAAAAAAAAzMyZAAAAAAAAzEyZwACAgKDAPT4+v0B/QEBA"], "planes": true}, "fractional": {"dtype": "f32", "shape": [3, 3], "chunks": ["AAAAAAAAzQCaAAAAAAAAzACZAACAAIBAzAAZgAA/P74/Pj8/"], "planes": true}}, "bonds": {"columns": 1, "count": 2, "ends": {"dtype": "u32", "shape": [2, 2], "chunks": ["AAEBAgAAAAAAAAAAAAAAAA=="], "planes": true}, "length": {"dtype": "f32", "shape": [2], "chunks": ["MwAzAPMAP0A="], "planes": true}, "strain": {"dtype": "f32", "shape": [2], "chunks": ["CgDXACMAvAA="], "planes": true}, "order": {"dtype": "u8", "shape": [2], "chunks": ["AgA="]}}, "periodicContext": {"id": "run", "index": 0, "tracks": {"dtype": "u32", "shape": [3], "chunks": ["AgABAAAAAAAAAAAA"], "planes": true}, "fractionalLow": {"dtype": "f32", "shape": [3, 3], "chunks": ["AADNAAAAzQCaAADMAAAAzACZAADMAIBAzACZgAA9P74/Pj8+"], "planes": true}, "fractionalHigh": {"dtype": "f32", "shape": [3, 3], "chunks": ["AADNmgAAZs1mAADMmQAAZsxmgABMGQBg5gwmPwA+P74/Pj8/"], "planes": true}, "low": "sites.cartesian", "high": {"dtype": "f32", "shape": [3, 3], "chunks": ["mgAzAAAAAAAAmQAzAAAAAAAAGQCzoCCAkLDQPoA+v0B/QEBA"], "planes": true}, "units": [[0, 1]], "required": [{"site": 1, "image": [0, 0, 1]}], "incoming": null, "columns": 1, "count": 3}}};

/** Written by `cavitas/studio/document_codec.py` `pack_polyhedra`: two solids as records and as packed columns. */
const POLYHEDRA = {"records": [{"site": 0, "symbol": "Al", "vertices": [[0.1, 0.2, 0.30000000000000004], [-0.0, 5e-324, 1e+300], [4.0, 5.0, 6.0], [1.5, -2.5, 3.25]], "corners": [[0, 0, 0, 0], [1, -1, 0, 1], [2, 0, 1, 0], [1, 0, 0, -1]], "faces": [[0, 1, 2], [0, 2, 3], [0, 3, 1], [1, 3, 2]], "rule": "contacts", "bonded": 3, "declined": 1}, {"site": 2, "symbol": "Si", "vertices": [[1.0, 2.0, 3.0], [2.0, 3.0, 4.0], [3.0, 1.0, 2.0], [0.5, 0.25, 0.125], [7.0, 8.0, 9.0]], "corners": [[0, 0, 0, 0], [1, 0, 0, 0], [2, 0, 0, 0], [0, 1, 1, 1], [1, 0, 0, 0]], "faces": [[0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1], [1, 4, 2], [2, 4, 3]], "rule": "nearest", "bonded": 0, "declined": 5}], "packed": {"columns": 1, "count": 2, "site": {"dtype": "u32", "shape": [2], "chunks": ["AAIAAAAAAAA="], "planes": true}, "symbols": ["Al", "Si"], "symbolOf": {"dtype": "u8", "shape": [2], "chunks": ["AAE="]}, "vertexStart": {"dtype": "u32", "shape": [3], "chunks": ["AAQJAAAAAAAAAAAA"], "planes": true}, "vertices": {"dtype": "f64", "shape": [9, 3], "chunks": ["mpo0AAGcAAAAAAAAAAAAAAAAAAAAAAAAAAAAmZkzAAB1AAAAAAAAAAAAAAAAAAAAAAAAAAAAmZkzAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAmZkzAACIAAAAAAAAAAAAAAAAAAAAAAAAAAAAmZkzAAA8AAAAAAAAAAAAAAAAAAAAAAAAAAAAmZkzAADkAAAAAAAAAAAAAAAAAAAAAAAAAAAAucnTAAA3EBQY+AQK8AAIAAgQCPAA4NDAHCAiPz8/gAB+QEBAP8BAP0BAQEBAQD9APz8/QEBA"], "planes": true}, "faceStart": {"dtype": "u32", "shape": [3], "chunks": ["AAQKAAAAAAAAAAAA"], "planes": true}, "faces": {"dtype": "u8", "shape": [10, 3], "chunks": ["AAECAAIDAAMBAQMCAAECAAIDAAMEAAQBAQQCAgQD"]}, "corners": {"dtype": "i32", "shape": [9, 4], "chunks": ["AAAAAAH/AAECAAEAAQAA/wAAAAABAAAAAgAAAAABAQEBAAAAAAAAAAD/AAAAAAAAAAAA/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAAAAAAAAAAA/wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAAAAAAAAAAA/wAAAAAAAAAAAAAAAAAAAAAAAAAA"], "planes": true}, "rules": ["contacts", "nearest"], "ruleOf": {"dtype": "u8", "shape": [2], "chunks": ["AAE="]}, "bonded": {"dtype": "u8", "shape": [2], "chunks": ["AwA="]}, "declined": {"dtype": "u8", "shape": [2], "chunks": ["AQU="]}}};

const scene = (fields: object) => ({ version: 10, title: "", ...fields }) as unknown as SceneDocument;

describe("a packed scene document", () => {
  it("reads Python's columns as exactly the values its records hold, bit for bit", () => {
    const decoded = decodeDocument(scene(FIXTURE.packed));
    const sites = sitesOf(decoded);
    expect(sites.symbols()).toEqual(FIXTURE.records.sites.map((site: { symbol: string }) => site.symbol));
    FIXTURE.records.sites.forEach((site: { cartesian: number[]; fractional: number[] }, index: number) => {
      expect(sites.cartesian(index)).toEqual(site.cartesian);
      expect(Object.is(sites.fractional(index)[0], site.fractional[0])).toBe(true);
      expect(sites.fractional(index)).toEqual(site.fractional);
    });
    const bonds = bondsOf({ ...decoded, crossBonds: [] });
    const records = bondsOf({ bonds: FIXTURE.records.bonds, crossBonds: [] });
    expect(bonds.length).toBe(records.length);
    for (let bond = 0; bond < bonds.length; bond += 1)
      for (const read of ["start", "end", "strain", "order"] as const) expect(bonds[read](bond)).toBe(records[read](bond));
  });

  it("reads Python's periodic context columns as exactly its lists, bit for bit", () => {
    const decoded = decodeDocument(scene(FIXTURE.packed));
    const context = decoded.periodicContext!;
    expect(context.tracks).toBeInstanceOf(Uint32Array);
    expect(context.low).toBeInstanceOf(Float64Array);
    const { tracks, fractionalLow, fractionalHigh, low, high, ...rest } = FIXTURE.records.periodicContext;
    const { tracks: _tracks, fractionalLow: _fractionalLow, fractionalHigh: _fractionalHigh, low: _low, high: _high, ...others } = context;
    expect(others).toEqual(rest);
    const read = envelopeOf(context);
    const lists = { fractionalLow, fractionalHigh, low, high };
    expect(read.length).toBe(tracks.length);
    tracks.forEach((track: number, site: number) => {
      expect(read.track(site)).toBe(track);
      for (const [box, points] of Object.entries(lists) as [keyof typeof lists, number[][]][])
        read[box](site).forEach((value, axis) => expect(Object.is(value, points[site][axis])).toBe(true));
    });
  });

  it("reads a high box sent as its low box's name as that box, and writes it back the same way", () => {
    const packed = structuredClone(FIXTURE.packed) as Record<string, any>;
    packed.periodicContext.high = "low";
    const context = decodeDocument(scene(packed)).periodicContext!;
    expect(context.high).toEqual(context.low);
    const written = encodeDocument(decodeDocument(scene(structuredClone(packed)))) as unknown as Record<string, any>;
    expect(written.periodicContext.high).toBe("low");
    expect(typeof written.periodicContext.fractionalHigh).toBe("object");
    packed.periodicContext.high = "fractionalLow";
    expect(() => decodeDocument(scene(packed))).toThrow(/names/);
  });

  it("writes a box that is a column but for a few rows as that column's name and those rows, and reads it back", () => {
    const count = 8;
    const cartesian = Float64Array.from({ length: 3 * count }, (_, at) => at / 7 - 1);
    const fractional = Float64Array.from({ length: 3 * count }, (_, at) => at / 29);
    const low = cartesian.slice();
    low.set([-0, 0, 5e-324], 3);
    const decoded = scene({
      sites: { count, symbols: ["O"], symbolOf: new Uint8Array(count), cartesian, fractional },
      periodicContext: { id: "run", index: 0, low, high: low.slice(), fractionalLow: fractional.slice(), fractionalHigh: fractional.slice() },
    });
    const written = JSON.parse(JSON.stringify(encodeDocument(decoded)));
    expect(written.periodicContext.low.same).toBe("sites.cartesian");
    expect(written.periodicContext.low.rows.shape).toEqual([1]);
    expect(written.periodicContext.high).toBe("low");
    expect(written.periodicContext.fractionalLow).toBe("sites.fractional");
    expect(written.periodicContext.fractionalHigh).toBe("fractionalLow");
    const read = decodeDocument(scene(written)).periodicContext!;
    const bits = (values: Float64Array) => Array.from(new BigUint64Array(values.buffer, values.byteOffset, values.length));
    expect(bits(read.low as Float64Array)).toEqual(bits(low));
    expect(bits(read.high as Float64Array)).toEqual(bits(low));
    expect(bits(read.fractionalHigh as Float64Array)).toEqual(bits(fractional));
  });

  it("reads a context of lists through the same accessor", () => {
    const context = envelopeOf(FIXTURE.records.periodicContext as never);
    expect(context.track(0)).toBe(2);
    expect(context.high(1)).toBe(FIXTURE.records.periodicContext.high[1]);
  });

  it("writes a table back as the columns it came from", () => {
    const decoded = decodeDocument(scene(FIXTURE.packed));
    expect(encodeDocument(decoded).sites).toEqual(FIXTURE.packed.sites);
    expect(encodeDocument(decoded).bonds).toEqual(FIXTURE.packed.bonds);
    expect(JSON.parse(JSON.stringify(encodeDocument(decoded))).periodicContext).toEqual(FIXTURE.packed.periodicContext);
    expect(JSON.parse(JSON.stringify(encodeDocument(decoded))).sites).toEqual(FIXTURE.packed.sites);
  });

  it("reads a first frame sent as the sites' name as their cartesians in Float32, and writes it back the same way", () => {
    const decoded = decodeDocument(scene({ ...FIXTURE.packed, frames: { count: 2, sites: 3, positions: { same: "sites.cartesian" } } }));
    const positions = decoded.frames!.positions as Float32Array;
    expect([...positions]).toEqual(FIXTURE.records.sites.flatMap((site: { cartesian: number[] }) => site.cartesian.map(Math.fround)));
    expect(encodeDocument(decoded).frames!.positions).toEqual({ same: "sites.cartesian" });
    positions[4] = 7;
    const written = encodeDocument(decoded).frames!.positions as string;
    expect([...new Float32Array(Uint8Array.from(atob(written), (c) => c.charCodeAt(0)).buffer)]).toEqual([...positions]);
  });

  it("reads a column written before byte planes, each value's bytes together, as the same values", () => {
    const planed = decodeDocument(scene(FIXTURE.packed));
    const together = decodeDocument(scene(FIXTURE.unplaned));
    expect(sitesOf(together).cartesians()).toEqual(sitesOf(planed).cartesians());
    expect(FIXTURE.packed.sites.cartesian.chunks).not.toEqual(FIXTURE.unplaned.sites.cartesian.chunks);
    const [left, right] = [planed, together].map((one) => bondsOf({ ...one, crossBonds: [] }));
    for (let bond = 0; bond < left.length; bond += 1) for (const read of ["start", "end", "strain"] as const) expect(right[read](bond)).toBe(left[read](bond));
  });

  it("reads a page's f32 columns as the records' values rounded to f32, every atom in its cell", () => {
    const decoded = decodeDocument(scene(FIXTURE.display));
    const sites = sitesOf(decoded);
    FIXTURE.records.sites.forEach((site: { cartesian: number[]; fractional: number[] }, index: number) => {
      expect(sites.cartesian(index)).toEqual(site.cartesian.map(Math.fround));
      expect(sites.fractional(index).map(Math.floor)).toEqual(site.fractional.map(Math.floor));
    });
    const bonds = bondsOf({ ...decoded, crossBonds: [] });
    FIXTURE.records.bonds.forEach((bond: { strain: number }, index: number) => expect(bonds.strain(index)).toBe(Math.fround(bond.strain)));
    const low = envelopeOf(decoded.periodicContext!).fractionalLow(1);
    expect(low).toEqual(FIXTURE.records.periodicContext.fractionalLow[1].map(Math.fround));
  });

  it("leaves a document of records as it is", () => {
    const records = scene(FIXTURE.records);
    expect(decodeDocument(records)).toBe(records);
    expect(encodeDocument(records)).toBe(records);
  });

  it("refuses a column that does not hold what its shape says", () => {
    const short = structuredClone(FIXTURE.packed);
    short.sites.cartesian.shape = [4, 3];
    expect(() => decodeDocument(scene(short))).toThrow(/shaped/);
    const wrongSite = structuredClone(FIXTURE.packed);
    wrongSite.sites.symbols = ["Al"];
    expect(() => decodeDocument(scene(wrongSite))).toThrow(/symbol/);
    const strayTrack = structuredClone(FIXTURE.packed);
    strayTrack.periodicContext.tracks.chunks = ["AwAAAAAAAAABAAAA"];
    expect(() => decodeDocument(scene(strayTrack))).toThrow(/tracks a site/);
    const shortBox = structuredClone(FIXTURE.packed);
    shortBox.periodicContext.fractionalHigh.chunks = [shortBox.periodicContext.fractionalHigh.chunks[0].slice(0, 32)];
    expect(() => decodeDocument(scene(shortBox))).toThrow(/holds/);
    const otherCount = structuredClone(FIXTURE.packed);
    otherCount.periodicContext.count = 2;
    expect(() => decodeDocument(scene(otherCount))).toThrow(/covers 2 sites/);
  });
});

describe("packed polyhedra", () => {
  const lattice = { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 };
  const withPolyhedra = (polyhedra: unknown) =>
    scene({ lattice, sites: FIXTURE.records.sites, bonds: [], crossBonds: [], guestIndices: [], polyhedra: structuredClone(polyhedra) });
  const owned = POLYHEDRA.records.map((solid) => solid.vertices.length);
  const everything = (read: Polyhedra) =>
    Array.from({ length: read.length }, (_, solid) => ({
      site: read.site(solid),
      symbol: read.symbol(solid),
      rule: read.rule(solid),
      declined: read.declined(solid),
      faces: Array.from({ length: read.faces(solid) }, (_, face) => [0, 1, 2].map((which) => read.faceCorner(solid, face, which))),
      vertices: Array.from({ length: owned[solid] }, (_, index) => [0, 1, 2].map((axis) => read.vertex(solid, index, axis))),
      corners: Array.from({ length: owned[solid] }, (_, index) => [read.cornerSite(solid, index), ...[0, 1, 2].map((axis) => read.cornerHop(solid, index, axis))]),
    }));

  it("reads Python's columns as exactly what its records hold, bit for bit", () => {
    const table = polyhedraOf(decodeDocument(withPolyhedra(POLYHEDRA.packed)));
    const records = polyhedraOf(withPolyhedra(POLYHEDRA.records));
    expect(table.length).toBe(2);
    expect(table.follows).toBe(true);
    const read = everything(table);
    POLYHEDRA.records.forEach((solid, at) =>
      solid.vertices.forEach((point, index) => point.forEach((value, axis) => expect(Object.is(read[at].vertices[index][axis], value)).toBe(true))));
    expect(read).toEqual(everything(records));
    expect(read[1].corners[3]).toEqual([0, 1, 1, 1]);
  });

  it("writes the table back as the columns it came from", () => {
    const decoded = decodeDocument(withPolyhedra(POLYHEDRA.packed));
    expect(JSON.parse(JSON.stringify(encodeDocument(decoded))).polyhedra).toEqual(POLYHEDRA.packed);
  });

  it("keeps a page's f32 vertices as f32, read and written", () => {
    const decoded = decodeDocument(withPolyhedra(POLYHEDRA.packed));
    const table = decoded.polyhedra as PolyhedronTable;
    const shown = { ...decoded, polyhedra: { ...table, vertices: Float32Array.from(table.vertices) } };
    const written = JSON.parse(JSON.stringify(encodeDocument(shown))).polyhedra;
    expect(written.vertices.dtype).toBe("f32");
    const read = decodeDocument(withPolyhedra(written)).polyhedra as PolyhedronTable;
    expect(read.vertices).toBeInstanceOf(Float32Array);
    expect([...read.vertices]).toEqual(POLYHEDRA.records.flatMap((solid) => solid.vertices.flat().map(Math.fround)));
  });

  it("keeps a column a record set lacks absent both ways", () => {
    const packed = structuredClone(POLYHEDRA.packed) as Record<string, unknown>;
    for (const key of ["corners", "rules", "ruleOf", "bonded", "declined"]) delete packed[key];
    const decoded = decodeDocument(withPolyhedra(packed));
    const read = polyhedraOf(decoded);
    expect(read.follows).toBe(false);
    expect(read.rule(0)).toBeUndefined();
    expect(read.declined(1)).toBeUndefined();
    expect(JSON.parse(JSON.stringify(encodeDocument(decoded))).polyhedra).toEqual(packed);
  });

  it("draws the same hulls from records and from columns", () => {
    const settings = { ...DEFAULT_SETTINGS, showPolyhedra: true };
    const one = { count: 1, mode: "both" };
    const cells = drawnCells(lattice as never, { a: { count: 2, mode: "both" }, b: one, c: one } as never, 0.5);
    const color = (symbol: string) => (symbol === "Al" ? "#aaaaaa" : "#336699");
    const fromRecords = hullMeshes(withPolyhedra(POLYHEDRA.records), settings, cells, color);
    const fromTable = hullMeshes(decodeDocument(withPolyhedra(POLYHEDRA.packed)), settings, cells, color);
    expect(fromRecords.length).toBeGreaterThan(1);
    expect(fromTable).toEqual(fromRecords);
  });

  it("leaves polyhedra sent as records as they are", () => {
    const records = withPolyhedra(POLYHEDRA.records);
    expect(decodeDocument(records).polyhedra).toBe(records.polyhedra);
    expect(encodeDocument(records)).toBe(records);
  });

  it("refuses a malformed column by name", () => {
    const spoilt = (spoil: (packed: Record<string, any>) => void) => {
      const packed = structuredClone(POLYHEDRA.packed) as Record<string, any>;
      spoil(packed);
      return () => decodeDocument(withPolyhedra(packed));
    };
    expect(spoilt((packed) => (packed.vertexStart.shape = [2]))).toThrow(/vertexStart: a packed column is shaped/);
    expect(spoilt((packed) => (packed.faces.chunks = ["AAEC"]))).toThrow(/faces: a packed column holds/);
    expect(spoilt((packed) => (packed.vertices.dtype = "u32"))).toThrow(/vertices: a packed column is u32/);
    expect(spoilt((packed) => (packed.symbols = ["Al"]))).toThrow(/symbolOf names past the 1 symbols/);
    expect(spoilt((packed) => (packed.corners = "none"))).toThrow(/corners is not a column/);
    expect(spoilt((packed) => (packed.faceStart.chunks = ["AAoEAAAAAAAAAAAA"]))).toThrow(/faceStart does not start at 0 and only grow/);
    expect(spoilt((packed) => (packed.faces.chunks = ["CQECAAIDAAMBAQMCAAECAAIDAAMEAAQBAQQCAgQD"]))).toThrow(/face names a vertex the solid does not have/);
    expect(spoilt((packed) => (packed.site.chunks = ["AAMAAAAAAAA="]))).toThrow(/centred on a site the document does not have/);
  });
});
