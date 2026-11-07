/**
 * A scene document's packed columns, read in and written back out.
 *
 * Python packs a large scene's sites, bonds, periodic context and polyhedra as
 * typed columns (`cavitas/studio/document_codec.py` states the shapes).
 * `decodeDocument` runs once, where a document enters a scene's store: sites
 * become a `SiteTable`, bonds a `BondTable` and polyhedra a `PolyhedronTable`,
 * read through `sitesOf`, `bondsOf` and `polyhedraOf` and never as objects,
 * and the context's per-site lists typed arrays, read through `envelopeOf`.
 * `encodeDocument` runs where a document leaves the page as text, so a table
 * never reaches `JSON.stringify`. A document of records passes through both
 * untouched.
 */
import { validateDocumentVersion } from "../core/validation";
import type { BondTable, CrossBondTable, Floats, PeriodicContext, PolyhedronTable, SceneDocument, SiteTable } from "../types";
import { isBondTable, isCrossBondTable } from "./bonds";
import { isPolyhedronTable } from "./polyhedra";
import { isTable } from "./sites";

export interface Block {
  dtype: "u8" | "u16" | "u32" | "i32" | "f32" | "f64";
  shape: number[];
  chunks?: string[];
  /** Each chunk holds its values' first bytes, then their second bytes, and so on (`cavitas/studio/document_codec.py`). */
  planes?: boolean;
  /** A block sent beside the page, as binary pages: its number among the scene's (`document/pieces.ts`). */
  piece?: number;
  /** The values of a block the page fetched, already decoded (`document/pieces.ts`); a float block may be widened. */
  values?: Column;
}

interface PackedSites {
  columns: number;
  count: number;
  symbols: string[];
  symbolOf: Block;
  cartesian: Block;
  fractional: Block;
}

interface PackedBonds {
  columns: number;
  count: number;
  ends: Block;
  length: Block;
  strain: Block;
  order: Block;
  /** A cross bond's hop to its second atom's cell, three a bond. */
  image?: Block;
}

type Index = Uint8Array | Uint16Array | Uint32Array;
const INDEX: Block["dtype"][] = ["u8", "u16", "u32"];
const indexDtype = (values: Index): Block["dtype"] => (values instanceof Uint8Array ? "u8" : values instanceof Uint16Array ? "u16" : "u32");

interface PackedPolyhedra {
  columns: number;
  count: number;
  site: Block;
  symbols: string[];
  symbolOf: Block;
  vertexStart: Block;
  vertices: Block;
  corners?: Block;
  faceStart: Block;
  faces: Block;
  rules?: PolyhedronTable["rules"];
  ruleOf?: Block;
  bonded?: Block;
  declined?: Block;
}

/** A box that is a named column, the same bit for bit but for the rows sent beside it. */
type Same = { same: Source; rows: Block; values: Block };
type PackedContext = Omit<PeriodicContext, "tracks" | Box> & { columns: number; count: number; tracks?: Block } & Partial<Record<Box, Block | Source | Same>>;

type Box = "fractionalLow" | "fractionalHigh" | "low" | "high";
const BOXES: readonly Box[] = ["fractionalLow", "fractionalHigh", "low", "high"];
type Source = Box | "sites.cartesian" | "sites.fractional";
/**
 * The columns a box may travel as, the same bit for bit but for the rows sent beside it (`cavitas/studio/document_codec.py`
 * `CONTEXT_SOURCES`): a still atom's box is its own point, and a one-frame scene's high box is its low one.
 */
const SOURCES: Record<Box, readonly Source[]> = {
  fractionalLow: ["sites.fractional"],
  fractionalHigh: ["fractionalLow", "sites.fractional"],
  low: ["sites.cartesian"],
  high: ["low", "sites.cartesian"],
};
/** The rows where `values` differ from `source` bit for bit, or null where more than a quarter do. */
function differing(values: Floats, source: Floats): number[] | null {
  if (values.length !== source.length || values.BYTES_PER_ELEMENT !== source.BYTES_PER_ELEMENT) return null;
  const bits = (column: Floats): ArrayLike<number | bigint> =>
    column instanceof Float64Array ? new BigUint64Array(column.buffer, column.byteOffset, column.length) : new Uint32Array(column.buffer, column.byteOffset, column.length);
  const left = bits(values);
  const right = bits(source);
  const rows: number[] = [];
  for (let row = 0; row < values.length / 3; row += 1) {
    if (left[3 * row] !== right[3 * row] || left[3 * row + 1] !== right[3 * row + 1] || left[3 * row + 2] !== right[3 * row + 2]) {
      rows.push(row);
      if (rows.length > values.length / 12) return null;
    }
  }
  return rows;
}
const siteColumns = (sites: SceneDocument["sites"]): Partial<Record<Source, Floats>> => {
  if (isTable(sites)) return { "sites.cartesian": sites.cartesian, "sites.fractional": sites.fractional };
  return {
    "sites.cartesian": Float64Array.from(sites.flatMap((site) => site.cartesian)),
    "sites.fractional": Float64Array.from(sites.flatMap((site) => site.fractional)),
  };
};

const CHUNK_ROWS = 65_536;
const ARRAYS = { u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array, f64: Float64Array } as const;

/** A float column as Python wrote it: exact (`f64`) or for display (`f32`), never widened (`Floats`). */
function floats(packed: Block, shape: number[]): Floats {
  return column(packed, shape, ["f64", "f32"]) as Floats;
}
/** A float block of any shape as Python wrote it, for a record outside the site tables (`viewer/volume.ts`). */
export function blockFloats(packed: Block): Floats {
  return floats(packed, packed.shape);
}
/** A block of any dtype and shape, decoded as it was written. */
export function blockValues(packed: Block): Column {
  return column(packed, packed.shape, [packed.dtype]);
}
const dtypeOf = (values: Floats): Block["dtype"] => (values instanceof Float64Array ? "f64" : "f32");
type Column = Uint8Array | Uint16Array | Uint32Array | Int32Array | Float32Array | Float64Array;
const VERTEX_DTYPES: Block["dtype"][] = ["f64", "f32"];

if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) throw new Error("cavitas reads packed scenes only on a little-endian machine");

const isPacked = (value: unknown): value is { columns: number } =>
  typeof value === "object" && value !== null && !Array.isArray(value) && "columns" in value;

/**
 * `document` with packed sites and bonds as tables.
 *
 * The arriving object is decoded in place, not copied: a page keeps the scene
 * it booted with (`window.__CAVITAS_SCENE__`), and holding its base64 text
 * beside the decoded columns cost a hundred megabytes at a million sites.
 */
export function decodeDocument(document: SceneDocument): SceneDocument {
  if (document.version !== undefined) validateDocumentVersion(document.version);
  const wire = document as unknown as { sites: unknown; bonds?: unknown; crossBonds?: unknown; metalSites?: unknown; periodicContext?: unknown; polyhedra?: unknown };
  if (![wire.sites, wire.bonds, wire.crossBonds, wire.periodicContext, wire.polyhedra].some(isPacked)) return document;
  const sites = isPacked(wire.sites) ? siteTable(wire.sites as PackedSites) : document.sites;
  const count = isTable(sites) ? sites.count : sites.length;
  const bonds = isPacked(wire.bonds) ? bondTable(wire.bonds as PackedBonds, count) : document.bonds;
  wire.sites = sites;
  if (bonds !== undefined) wire.bonds = bonds;
  if (isPacked(wire.crossBonds)) wire.crossBonds = crossBondTable(wire.crossBonds as PackedBonds, count);
  const metal = wire.metalSites as Block | number[] | undefined;
  if (metal && !Array.isArray(metal) && !ArrayBuffer.isView(metal)) wire.metalSites = column(metal, [metal.shape[0]], ["u32"]);
  if (isPacked(wire.polyhedra)) wire.polyhedra = polyhedronTable(wire.polyhedra as PackedPolyhedra, count);
  if (isPacked(wire.periodicContext)) wire.periodicContext = contextColumns(wire.periodicContext as PackedContext, count, siteColumns(sites as SceneDocument["sites"]));
  const frames = document.frames as { positions: unknown } | undefined;
  // The first frame is the sites' cartesians: the same array where they came as f32, never written by either reader.
  const first = isFirstPose(frames?.positions) ? siteColumns(sites as SceneDocument["sites"])["sites.cartesian"]! : null;
  if (first) frames!.positions = first instanceof Float32Array ? first : Float32Array.from(first);
  return document;
}

/** A first frame that is the sites' own cartesians, named rather than sent again (`cavitas/studio/document_codec.py`). */
const FIRST_POSE = "sites.cartesian";
const isFirstPose = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !ArrayBuffer.isView(value) && (value as { same?: unknown }).same === FIRST_POSE;

/** `positions` as text carries it: the name of the sites' cartesians where it is them, else base64. */
function encodedPositions(positions: Float32Array, sites: SceneDocument["sites"]): string | { same: string } {
  const cartesian = siteColumns(sites)["sites.cartesian"]!;
  const same = positions.length === cartesian.length && positions.every((value, at) => Object.is(value, Math.fround(cartesian[at])));
  return same ? { same: FIRST_POSE } : toBase64(new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength));
}

/** `document` as text can carry it: its tables packed again. */
export function encodeDocument(document: SceneDocument): SceneDocument {
  // A written or copied document carries its polyhedra whole (`spec/rendering/scene-document.md`).
  if (document.polyhedraBuilt === false)
    throw new Error("cavitas: this scene's polyhedra are not built yet; show them once (Structure → Polyhedra), then write it again");
  const sites = document.sites;
  const bonds = document.bonds;
  const context = document.periodicContext;
  const typedContext = context !== undefined && (["tracks", ...BOXES] as const).some((key) => ArrayBuffer.isView(context[key]));
  const typedPositions = document.frames?.positions instanceof Float32Array;
  const polyhedra = document.polyhedra;
  const cross = document.crossBonds;
  if (!isTable(sites) && !isBondTable(bonds) && !isCrossBondTable(cross) && !typedContext && !typedPositions && !isPolyhedronTable(polyhedra))
    return document;
  const out = { ...document } as unknown as Record<string, unknown>;
  if (isCrossBondTable(cross)) out.crossBonds = { ...packBonds(cross), image: block(cross.image, "i32", [cross.count, 3]) };
  if (document.metalSites instanceof Uint32Array) out.metalSites = block(document.metalSites, "u32", [document.metalSites.length]);
  if (isPolyhedronTable(polyhedra)) out.polyhedra = packPolyhedra(polyhedra);
  if (typedPositions) out.frames = { ...document.frames, positions: encodedPositions(document.frames!.positions as Float32Array, sites) };
  if (typedContext) out.periodicContext = packContext(context, isTable(sites) ? sites.count : sites.length, siteColumns(sites));
  if (isBondTable(bonds)) out.bonds = packBonds(bonds);
  if (!isTable(sites)) return out as unknown as SceneDocument;
  const packed: PackedSites = {
    columns: 1,
    count: sites.count,
    symbols: [...sites.symbols],
    symbolOf: block(sites.symbolOf, indexDtype(sites.symbolOf), [sites.count]),
    cartesian: block(sites.cartesian, dtypeOf(sites.cartesian), [sites.count, 3]),
    fractional: block(sites.fractional, dtypeOf(sites.fractional), [sites.count, 3]),
  };
  out.sites = packed;
  return out as unknown as SceneDocument;
}

/** A table of the sites a document still carries as Python wrote them, or null when it is not packed. */
export function packedSiteTable(sites: object): SiteTable | null {
  return isPacked(sites) ? siteTable(sites as unknown as PackedSites) : null;
}

/** A context's per-site lists as typed arrays, when it still carries them as Python packed them; null when it is not packed. */
export function packedContext(context: object): PeriodicContext | null {
  return isPacked(context) ? contextColumns(context as PackedContext, (context as PackedContext).count, {}) : null;
}

/** A table of the polyhedra a document still carries as Python wrote them, or null when they are not packed. */
export function packedPolyhedronTable(polyhedra: object): PolyhedronTable | null {
  return isPacked(polyhedra) ? polyhedronTable(polyhedra as PackedPolyhedra, Infinity) : null;
}

function contextColumns(packed: PackedContext, sites: number, columns: Partial<Record<Source, Floats>>): PeriodicContext {
  const { columns: _columns, count, tracks, ...context } = packed;
  if (count !== sites) throw new Error(`a packed periodic context covers ${count} sites, the document has ${sites}`);
  const out = context as unknown as PeriodicContext;
  if (tracks) {
    out.tracks = column(tracks, [count], ["u32"]) as Uint32Array;
    for (const track of out.tracks) if (track >= count) throw new Error("a periodic context tracks a site the document does not have");
  }
  const boxes: Partial<Record<Source, Floats>> = { ...columns };
  for (const key of BOXES) {
    const held = packed[key];
    if (!held) continue;
    if (typeof held === "string" || "same" in held) {
      const name = typeof held === "string" ? held : held.same;
      const source = boxes[name];
      if (!SOURCES[key].includes(name) || !source) throw new Error(`a packed periodic context's ${key} names ${name}, which it cannot be`);
      if (typeof held === "string") {
        out[key] = boxes[key] = source;
        continue;
      }
      const rows = column(held.rows, [held.rows.shape[0]], ["u32"]) as Uint32Array;
      const values = floats(held.values, [rows.length, 3]);
      const own = source.slice();
      rows.forEach((row, at) => {
        if (row >= count) throw new Error(`a packed periodic context's ${key} changes a row past the last site`);
        own.set(values.subarray(3 * at, 3 * at + 3), 3 * row);
      });
      out[key] = boxes[key] = own;
      continue;
    }
    out[key] = boxes[key] = floats(held, [count, 3]);
  }
  return out;
}

function packContext(context: PeriodicContext, count: number, columns: Partial<Record<Source, Floats>>): PackedContext {
  const out = { ...context, columns: 1, count } as unknown as Record<string, unknown>;
  if (ArrayBuffer.isView(context.tracks)) out.tracks = block(context.tracks, "u32", [count]);
  const boxes: Partial<Record<Source, Floats>> = { ...columns };
  for (const key of BOXES) {
    const values = context[key];
    if (!ArrayBuffer.isView(values)) continue;
    boxes[key] = values as Floats;
    let best: { name: Source; rows: number[] } | null = null;
    for (const name of SOURCES[key]) {
      const source = boxes[name];
      const rows = source && name !== key ? differing(values as Floats, source) : null;
      if (rows && (!best || rows.length < best.rows.length)) best = { name, rows };
    }
    if (!best) {
      out[key] = block(values as Float64Array, "f64", [count, 3]);
      continue;
    }
    const changed = new Float64Array(best.rows.length * 3);
    best.rows.forEach((row, at) => changed.set((values as Float64Array).subarray(3 * row, 3 * row + 3), 3 * at));
    out[key] = best.rows.length === 0 ? best.name
      : { same: best.name, rows: block(Uint32Array.from(best.rows), "u32", [best.rows.length]), values: block(changed, "f64", [best.rows.length, 3]) };
  }
  return out as unknown as PackedContext;
}

function siteTable(packed: PackedSites): SiteTable {
  const count = packed.count;
  const symbolOf = column(packed.symbolOf, [count], ["u8", "u16", "u32"]) as SiteTable["symbolOf"];
  for (const index of symbolOf) if (index >= packed.symbols.length) throw new Error("a packed site names a symbol the document does not list");
  return {
    count,
    symbols: packed.symbols,
    symbolOf,
    cartesian: floats(packed.cartesian, [count, 3]),
    fractional: floats(packed.fractional, [count, 3]),
  };
}

function packBonds(bonds: BondTable): PackedBonds {
  return {
    columns: 1,
    count: bonds.count,
    ends: block(bonds.ends, "u32", [bonds.count, 2]),
    length: block(bonds.length, dtypeOf(bonds.length), [bonds.count]),
    strain: block(bonds.strain, dtypeOf(bonds.strain), [bonds.count]),
    order: block(bonds.order, "u8", [bonds.count]),
  };
}

function crossBondTable(packed: PackedBonds, sites: number): CrossBondTable {
  if (!packed.image) throw new Error("packed cross bonds carry no image column");
  return { ...bondTable(packed, sites), image: column(packed.image, [packed.count, 3], ["i32"]) as Int32Array };
}

function bondTable(packed: PackedBonds, sites: number): BondTable {
  const count = packed.count;
  const ends = column(packed.ends, [count, 2], ["u32"]) as Uint32Array;
  for (const end of ends) if (end >= sites) throw new Error("a packed bond names a site the document does not have");
  return {
    count,
    ends,
    length: floats(packed.length, [count]),
    strain: floats(packed.strain, [count]),
    order: column(packed.order, [count], ["u8"]) as Uint8Array,
  };
}

function polyhedronTable(packed: PackedPolyhedra, sites: number): PolyhedronTable {
  const count = packed.count;
  const read = (key: Exclude<keyof PackedPolyhedra, "columns" | "count" | "symbols" | "rules">, shape: number[], allowed: Block["dtype"][]): Column => {
    const held = packed[key];
    if (typeof held !== "object" || held === null || !(Array.isArray(held.chunks) || held.values)) throw new Error(`a packed ${key} is not a column`);
    try {
      return column(held, shape, allowed);
    } catch (error) {
      throw new Error(`a packed ${key}: ${(error as Error).message}`);
    }
  };
  const named = (names: "symbols" | "rules", index: "symbolOf" | "ruleOf"): Index => {
    const which = read(index, [count], INDEX) as Index;
    for (const at of which) if (at >= packed[names]!.length) throw new Error(`a packed ${index} names past the ${packed[names]!.length} ${names} it lists`);
    return which;
  };
  const starts = (key: "vertexStart" | "faceStart"): Uint32Array => {
    const values = read(key, [count + 1], ["u32"]) as Uint32Array;
    if (values[0] !== 0 || values.some((value, at) => at > 0 && value < values[at - 1])) throw new Error(`a packed ${key} does not start at 0 and only grow`);
    return values;
  };
  const site = read("site", [count], ["u32"]) as Uint32Array;
  for (const one of site) if (one >= sites) throw new Error("a packed polyhedron is centred on a site the document does not have");
  const vertexStart = starts("vertexStart");
  const faceStart = starts("faceStart");
  const vertices = read("vertices", [vertexStart[count], 3], VERTEX_DTYPES) as PolyhedronTable["vertices"];
  const faces = read("faces", [faceStart[count], 3], INDEX) as Index;
  for (let solid = 0; solid < count; solid += 1) {
    const owned = vertexStart[solid + 1] - vertexStart[solid];
    for (let at = 3 * faceStart[solid]; at < 3 * faceStart[solid + 1]; at += 1)
      if (faces[at] >= owned) throw new Error("a packed polyhedron's face names a vertex the solid does not have");
  }
  const table: { -readonly [Key in keyof PolyhedronTable]: PolyhedronTable[Key] } = {
    count, site, symbols: packed.symbols, symbolOf: named("symbols", "symbolOf"), vertexStart, vertices, faceStart, faces,
  };
  if (packed.corners) {
    const corners = read("corners", [vertexStart[count], 4], ["i32"]) as Int32Array;
    for (let at = 0; at < corners.length; at += 4)
      if (corners[at] < 0 || corners[at] >= sites) throw new Error("a packed polyhedron's corner stands on a site the document does not have");
    table.corners = corners;
  }
  if (packed.rules) {
    table.rules = packed.rules;
    table.ruleOf = named("rules", "ruleOf");
  }
  if (packed.bonded) table.bonded = read("bonded", [count], INDEX) as Index;
  if (packed.declined) table.declined = read("declined", [count], INDEX) as Index;
  return table;
}

function packPolyhedra(table: PolyhedronTable): PackedPolyhedra {
  const { count, vertexStart, faceStart } = table;
  const out: PackedPolyhedra = {
    columns: 1,
    count,
    site: block(table.site, "u32", [count]),
    symbols: [...table.symbols],
    symbolOf: block(table.symbolOf, indexDtype(table.symbolOf), [count]),
    vertexStart: block(vertexStart, "u32", [count + 1]),
    vertices: block(table.vertices, table.vertices instanceof Float64Array ? "f64" : "f32", [vertexStart[count], 3]),
    faceStart: block(faceStart, "u32", [count + 1]),
    faces: block(table.faces, indexDtype(table.faces), [faceStart[count], 3]),
  };
  if (table.corners) out.corners = block(table.corners, "i32", [vertexStart[count], 4]);
  if (table.rules && table.ruleOf) {
    out.rules = [...table.rules];
    out.ruleOf = block(table.ruleOf, indexDtype(table.ruleOf), [count]);
  }
  if (table.bonded) out.bonded = block(table.bonded, indexDtype(table.bonded), [count]);
  if (table.declined) out.declined = block(table.declined, indexDtype(table.declined), [count]);
  return out;
}

function column(packed: Block, shape: number[], allowed: Block["dtype"][]): Column {
  if (!allowed.includes(packed.dtype)) throw new Error(`a packed column is ${packed.dtype}, expected ${allowed.join(" or ")}`);
  if (packed.shape.length !== shape.length || packed.shape.some((size, axis) => size !== shape[axis]))
    throw new Error(`a packed column is shaped ${JSON.stringify(packed.shape)}, expected ${JSON.stringify(shape)}`);
  const Kind = ARRAYS[packed.dtype];
  const total = shape.reduce((product, size) => product * size, 1);
  if (packed.values) {
    if (packed.values.length !== total) throw new Error(`a packed column holds ${packed.values.length} values, expected ${total}`);
    return packed.values;
  }
  if (packed.piece !== undefined) throw new Error("a packed column was to be fetched beside the page and was not");
  const values = new Kind(total);
  const perRow = values.length / Math.max(shape[0], 1);
  let at = 0;
  for (const chunk of packed.chunks ?? []) {
    const read = fromBase64(chunk);
    if (read.byteLength % Kind.BYTES_PER_ELEMENT) throw new Error("a packed column's chunk ends inside a value");
    const bytes = packed.planes ? interleaved(read, Kind.BYTES_PER_ELEMENT) : read;
    const part = new Kind(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength / Kind.BYTES_PER_ELEMENT);
    if (part.length > CHUNK_ROWS * perRow || at + part.length > values.length) throw new Error("a packed column holds more values than its shape");
    values.set(part, at);
    at += part.length;
  }
  if (at !== values.length) throw new Error(`a packed column holds ${at} values, expected ${values.length}`);
  return values;
}

function block(values: Column, dtype: Block["dtype"], shape: number[]): Block {
  const perRow = values.length / Math.max(shape[0], 1);
  const chunks: string[] = [];
  for (let start = 0; start < values.length; start += CHUNK_ROWS * perRow) {
    const part = values.subarray(start, start + CHUNK_ROWS * perRow);
    chunks.push(toBase64(planed(new Uint8Array(part.buffer, part.byteOffset, part.byteLength), values.BYTES_PER_ELEMENT)));
  }
  return values.BYTES_PER_ELEMENT > 1 ? { dtype, shape, chunks, planes: true } : { dtype, shape, chunks };
}

/** Values' bytes as planes: every value's first byte, then every second byte, and so on. */
function planed(bytes: Uint8Array, width: number): Uint8Array {
  if (width === 1) return bytes;
  const count = bytes.length / width;
  const out = new Uint8Array(bytes.length);
  for (let plane = 0; plane < width; plane += 1)
    for (let value = 0, from = plane, to = plane * count; value < count; value += 1, from += width, to += 1) out[to] = bytes[from];
  return out;
}

/** Planes back to values, each value's bytes together. */
function interleaved(bytes: Uint8Array, width: number): Uint8Array {
  if (width === 1) return bytes;
  const count = bytes.length / width;
  const out = new Uint8Array(bytes.length);
  for (let plane = 0; plane < width; plane += 1)
    for (let value = 0, from = plane * count, to = plane; value < count; value += 1, from += 1, to += width) out[to] = bytes[from];
  return out;
}

/** Decoded into a fresh buffer, so a view of any element size starts aligned. */
export function fromBase64(text: string): Uint8Array {
  const native = (Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array }).fromBase64;
  if (native) return native(text);
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  const native = (bytes as unknown as { toBase64?: () => string }).toBase64;
  if (native) return native.call(bytes);
  let binary = "";
  for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(binary);
}

/**
 * Polyhedra a scene was opened without, admitted as a document's own block is (`spec/rendering/scene-document.md`):
 * every column checked against `sites` and refused by its name, or not admitted at all.
 */
export function decodePolyhedra(packed: unknown, sites: number): PolyhedronTable {
  if (!isPacked(packed)) throw new Error("the polyhedra reply is not a packed polyhedra block");
  return polyhedronTable(packed as PackedPolyhedra, sites);
}
