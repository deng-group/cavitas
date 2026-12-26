/**
 * The shared row store on the card (`spec/rendering/md60.md`, "Shared row store"): the rows every eligible atom and bond
 * group draws from, encoded once a change of its rows (`gpu/row-store-encode.ts`), spatially sorted, compact, and read
 * back by `gpu/row-store-wgsl.ts`. One responsibility: holding each rows texture's encoding on the card while it is
 * drawn. A group it cannot hold (too many atom styles, rows the page let go) keeps its rows mirrored as they are.
 * Later stages (screen-space effects, a compute small-primitive bin, polyhedra corners) read the same buffers.
 */
import type { Texture } from "three";
import { htmlBoot } from "../../state/html-boot";
import { ATOM_TEXELS, BOND_TEXELS } from "../gl/instances";
import { pendingSite } from "../gl/packed-textures";
import type { Item } from "./drawer-context";
import { encodeAtoms, encodeBonds, type EncodedRows } from "./row-store-encode";
import { siteCellsOf, type SiteCells, type SiteXyz } from "./row-store-cells";
import { rowsFromStore } from "./row-store-restore";
import { SPLAT_PIXELS } from "./splat";
import { POSITIONS_STAGED } from "./positions-stage";

/**
 * `window.__CAVITAS_ENGINE_ROWS__ = false`, read once at boot, keeps every group's rows mirrored as they are, with
 * stored shapes for culled groups: the reference the engine's pictures are compared with. Off too under
 * `__CAVITAS_STORED_SHAPES__` and the splat path, which read stored shapes, and without the shared positions stage, as
 * the engine's culling test reads one position buffer (`positionsOne`).
 */
const ENABLED = htmlBoot("__CAVITAS_ENGINE_ROWS__") !== false && htmlBoot("__CAVITAS_STORED_SHAPES__") !== true && !SPLAT_PIXELS && POSITIONS_STAGED;

/** Bytes a write sends at most: one large write keeps the browser's staging at its size. */
const PAGE_BYTES = 1 << 20;

/**
 * Whether the store may hold a group's rows: an opaque group's atoms or bonds that culling may leave out, not one layer,
 * not a marker, not periodic copies (their compact copies and near rows read the rows as they are), not a parts
 * silhouette.
 */
export function engineEligible(item: Item): boolean {
  return ENABLED && (item.kind === "atoms" || item.kind === "bonds") && item.culled && !item.layered && !item.marker &&
    !item.farLod && !item.copies && !item.partsWriter && !item.points && Boolean(item.rows);
}

/**
 * Whether a group may read rows the store holds for another group: an outline's widened atoms over the same rows (opaque
 * atoms or bonds whose draws compute their shapes, not a marker, not copies, not a parts silhouette, drawn in the store's
 * order, which only an exact depth tie could tell from theirs), or the coverage pass's points, whose list of rows is
 * renumbered to the store's order and keeps its own (`gpu/coverage.ts`), or the second pass over a group's rows for what a
 * layer's values let light through, drawn in the rows' own order (`gpu/atom-looks.ts` `orderOf`).
 */
function storeReader(item: Item): boolean {
  if (!ENABLED || !item.rows) return false;
  if (item.kind === "coverage") return true;
  return (item.kind === "atoms" || item.kind === "bonds") && Boolean(item.computedShapes) && !item.layered && !item.marker &&
    !item.farLod && !item.copies && !item.partsWriter && (!item.material.transparent || Boolean(item.material.userData.seeThrough));
}

/** The group's shown frame, where its rows name sites. */
function framesOf(item: Item): Texture | null {
  const u = item.material.uniforms;
  if (((u.useSites?.value as number | undefined) ?? 1) < 0.5) return null;
  return (u.positionsFrom?.value as Texture | null | undefined) ?? null;
}

/** The sites a position texture holds: its texels. */
const sitesIn = (texture: Texture): number => (texture.image as { width: number; height: number }).width * (texture.image as { width: number; height: number }).height;

/** Each site's place from a frame, for the cells: its floats, or its packed integers while those are unwritten. */
function siteXyzOf(texture: Texture): SiteXyz {
  const data = (texture.image as { data?: Float32Array }).data;
  return (site: number, out: Float64Array) => {
    if (pendingSite(texture, site, out)) return true;
    if (!data || site < 0 || site * 4 + 2 >= data.length) return false;
    out[0] = data[site * 4];
    out[1] = data[site * 4 + 1];
    out[2] = data[site * 4 + 2];
    return true;
  };
}

/** One rows texture's encoding: what it was made from, the order a later encoding may keep, its buffer (null: not held). */
interface Entry { version: number; written: number; count: number; kind: Item["kind"]; encoded: EncodedRows | null; buffer: GPUBuffer | null; inverse?: Uint32Array }

export interface RowStore {
  /**
   * Whether the store holds `item`'s rows as they stand: encoded first where an eligible group's rows changed; for a
   * group that may read another's (`storeReader`), only where they are held already.
   */
  ensure(item: Item): boolean;
  /**
   * The items of a frame that draw from the store; every other rows texture's encoding given back, but those `kept`
   * says to keep (rows the page let go, held only here).
   */
  prepare(items: readonly Item[], kept?: (texture: Texture) => boolean): Set<Item>;
  /** Whether the store holds an encoding of `texture`'s rows as they stand. */
  holds(texture: Texture): boolean;
  /** `texture`'s rows read back from the card and decoded into `length` floats; null where the store does not hold them. */
  restore(texture: Texture, length: number): Promise<Float32Array | null>;
  /** Give back `texture`'s encoding. */
  forget(texture: Texture): void;
  /** The store's buffer for `item`, or null where it does not hold its rows. */
  bufferOf(item: Item): GPUBuffer | null;
  /** Each original row's place in the store's order, for a reader that names rows (the coverage list); null where not held. */
  inverseOf(item: Item): Uint32Array | null;
  /** The cells the store sorted `item`'s rows by, or null. */
  cellsOf(item: Item): SiteCells | null;
  /** The box of `item`'s sites when its cells were made and its rows' largest radius (the header's), or null where not held. */
  extentOf(item: Item): { box: Float64Array; radius: number } | null;
  /** Rows the last encodings held, and their tables' sizes: for checks. */
  readonly last: { kind: string; count: number; styles: number; places: number; bytes: number }[];
  held(): number;
  dispose(): void;
}

/**
 * The row store on `device`; `sent` counts the bytes each encoding sends.
 * Usage: `store.prepare(items)` once a frame, then `store.bufferOf(item)` where rows are bound.
 */
export function rowStoreFor(device: GPUDevice, sent: (bytes: number) => void): RowStore {
  const entries = new Map<Texture, Entry>();
  const last: RowStore["last"] = [];
  /** Each run of sites' cells, by how many sites its frames hold: made once, from the first frame encoded, and kept. */
  const cellSets = new Map<number, SiteCells>();

  /** The cells of the sites `item`'s rows name, made the first time a frame of their size is encoded. */
  const cellsFor = (item: Item): SiteCells | null => {
    const frames = framesOf(item);
    if (!frames) return null;
    const sites = sitesIn(frames);
    let cells = cellSets.get(sites);
    if (!cells) cellSets.set(sites, (cells = siteCellsOf(sites, siteXyzOf(frames))));
    return cells;
  };

  /** `words` on the card, sent a page at a time. */
  const upload = (words: Uint32Array): GPUBuffer => {
    const buffer = device.createBuffer({ size: Math.max(16, words.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC });
    for (let start = 0; start < words.byteLength; start += PAGE_BYTES) {
      device.queue.writeBuffer(buffer, start, words as Uint32Array<ArrayBuffer>, start / 4, Math.min(PAGE_BYTES, words.byteLength - start) / 4);
    }
    sent(words.byteLength);
    return buffer;
  };

  /** `item`'s rows encoded as they stand now, keeping the previous encoding's order where the sites are the same. */
  const encode = (item: Item, previous: Entry | undefined): Entry => {
    const texture = item.rows as Texture;
    const data = (texture.image as { data: Float32Array }).data;
    const texels = item.kind === "atoms" ? ATOM_TEXELS : BOND_TEXELS;
    const entry: Entry = { version: texture.version, written: (texture.userData.written as number | undefined) ?? 0, count: item.count, kind: item.kind, encoded: null, buffer: null };
    if (!data || data.length < item.count * texels * 4 || item.count <= 0) return entry;
    const before = previous?.kind === item.kind ? previous.encoded : null;
    const cells = cellsFor(item);
    const encoded = item.kind === "atoms" ? encodeAtoms(data, item.count, cells, before) : encodeBonds(data, item.count, cells, before);
    if (!encoded) return entry;
    entry.buffer = upload(encoded.words);
    last.unshift({ kind: item.kind, count: encoded.count, styles: encoded.styles, places: encoded.places, bytes: encoded.words.byteLength });
    last.length = Math.min(last.length, 4);
    // The order and sites stay on the page for the next encoding; the words live on the card alone.
    entry.encoded = { ...encoded, words: new Uint32Array(0) };
    return entry;
  };

  /** Whether `held` is the encoding of `item`'s rows as they stand. */
  const current = (item: Item, held: Entry | undefined): boolean => {
    const texture = item.rows as Texture;
    return Boolean(held) && held!.version === texture.version && held!.written === ((texture.userData.written as number | undefined) ?? 0) &&
      held!.count === item.count && held!.kind === item.kind;
  };

  /** Whether the store holds a current encoding of `item`'s rows, made by an eligible group of the kind it reads; for a reader. */
  const readable = (item: Item): boolean => {
    const texture = item.rows as Texture | null;
    const held = texture ? entries.get(texture) : undefined;
    if (!storeReader(item) || !held?.buffer) return false;
    return held.version === texture!.version && held.written === ((texture!.userData.written as number | undefined) ?? 0) &&
      held.kind === (item.kind === "coverage" ? "atoms" : item.kind);
  };

  /** The entry for `item`'s rows, encoded again where its rows' version, writes or count moved. */
  const entryOf = (item: Item): Entry => {
    const texture = item.rows as Texture;
    const held = entries.get(texture);
    if (held && current(item, held)) return held;
    held?.buffer?.destroy();
    const made = encode(item, held);
    entries.set(texture, made);
    return made;
  };

  /** An entry's rows read back and decoded (`gpu/row-store-restore.ts`). */
  const restoreOf = async (entry: Entry | undefined, length: number): Promise<Float32Array | null> => {
    if (!entry?.buffer || !entry.encoded) return null;
    const { buffer, encoded } = entry;
    const back = device.createBuffer({ size: buffer.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = device.createCommandEncoder();
    encoder.copyBufferToBuffer(buffer, 0, back, 0, buffer.size);
    device.queue.submit([encoder.finish()]);
    await back.mapAsync(GPUMapMode.READ);
    const words = new Uint32Array(back.getMappedRange().slice(0));
    back.unmap();
    back.destroy();
    return rowsFromStore(encoded, words, length);
  };

  return {
    ensure: (item) => (engineEligible(item) ? entryOf(item).buffer !== null : readable(item)),
    prepare(items, kept = () => false) {
      const engine = new Set<Item>();
      const used = new Set<Texture>();
      for (const item of items) {
        if (!engineEligible(item)) continue;
        used.add(item.rows as Texture);
        if (entryOf(item).buffer) engine.add(item);
      }
      for (const [texture, entry] of entries) if (!used.has(texture) && !kept(texture)) { entry.buffer?.destroy(); entries.delete(texture); }
      if (!entries.size) cellSets.clear();
      for (const item of items) if (!engine.has(item) && readable(item)) engine.add(item);
      return engine;
    },
    holds(texture) {
      const held = entries.get(texture);
      return Boolean(held?.buffer) && held!.version === texture.version && held!.written === ((texture.userData.written as number | undefined) ?? 0);
    },
    restore: (texture, length) => restoreOf(entries.get(texture), length),
    forget(texture) {
      entries.get(texture)?.buffer?.destroy();
      entries.delete(texture);
    },
    bufferOf: (item) => (item.rows ? entries.get(item.rows)?.buffer ?? null : null),
    cellsOf: (item) => (item.rows ? entries.get(item.rows)?.encoded?.cells ?? null : null),
    extentOf: (item) => {
      const encoded = item.rows ? entries.get(item.rows)?.encoded : null;
      const box = encoded?.cells?.box;
      return encoded && box && box[0] <= box[3] && encoded.radius !== undefined ? { box, radius: encoded.radius } : null;
    },
    inverseOf(item) {
      const entry = item.rows ? entries.get(item.rows) : undefined;
      if (!entry?.encoded) return null;
      if (!entry.inverse) {
        const { order } = entry.encoded;
        entry.inverse = new Uint32Array(order.length);
        for (let at = 0; at < order.length; at += 1) entry.inverse[order[at]] = at;
      }
      return entry.inverse;
    },
    last,
    held: () => [...entries.values()].reduce((sum, entry) => sum + (entry.buffer?.size ?? 0), 0),
    dispose() {
      for (const entry of entries.values()) entry.buffer?.destroy();
      entries.clear();
      cellSets.clear();
    },
  };
}
