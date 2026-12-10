/**
 * A followed hull's corners packed compactly for WebGPU (`spec/rendering/md60.md`, plan item 7 of the frame-cost analysis): a hull
 * triangle that follows the played frame names its three sites and their lattice offsets, and each of its three
 * vertices carried all of them (19 floats a vertex, 228 bytes a triangle). Here each distinct corner is two floats (its
 * site, and its offset's place in a table of the mesh's distinct offsets) and a triangle three corner indices, drawn
 * indexed: the vertex stage computes each corner once from the shared positions stage, not once for each triangle that
 * meets it (`SURFACE` in `gpu/shader-shapes.ts`, `Group.packing` 4), and the face's normal is taken in the fragment from
 * screen-space derivatives. This is this project's own construction on indexed drawing with an offset table
 * (`spec/rendering/md60.md`, 2026-11-29).
 */
import type { BufferAttribute, BufferGeometry, InterleavedBufferAttribute } from "three";

/** The attributes whose versions say a followed hull changed. */
const FOLLOWED = ["position", "normal", "faceSites", "offsetA", "offsetB", "offsetC", "corner"];

/** The most distinct offsets a packed mesh may hold: a triangle's three places fit eight bits each in one exact float. */
export const MOST_OFFSETS = 256;

/** Floats before the offset table: the triangle count, the offset count and two unused. */
const HEADER = 4;

type Attribute = BufferAttribute | InterleavedBufferAttribute;

/** The index of offset (x, y, z) in `table` (flat triples), added where new; -1 once the table is full. */
function placeOf(table: number[], x: number, y: number, z: number): number {
  for (let at = 0; at < table.length; at += 3) if (table[at] === x && table[at + 1] === y && table[at + 2] === z) return at / 3;
  if (table.length / 3 >= MOST_OFFSETS) return -1;
  table.push(x, y, z);
  return table.length / 3 - 1;
}

/** Whether every triangle's three vertices carry corners 0, 1 and 2 in order, as `gl/shapes.ts` writes them. */
function cornersInOrder(corner: Attribute, triangles: number): boolean {
  for (let t = 0; t < triangles; t += 1) {
    if (corner.getX(3 * t) !== 0 || corner.getX(3 * t + 1) !== 1 || corner.getX(3 * t + 2) !== 2) return false;
  }
  return true;
}

/** A followed hull packed for WebGPU: its distinct corners and offsets (`data`), and three corner indices a triangle. */
export interface PackedHull {
  /** Header (triangles, offsets, corners, 0), the offset table (four floats an offset), then two floats a corner. */
  readonly data: Float32Array<ArrayBuffer>;
  /** Each triangle's three corners, in the geometry's triangle and corner order. */
  readonly indices: Uint32Array<ArrayBuffer>;
}

/**
 * The distinct (site, offset place) corners of `geometry`'s triangles as flat pairs, and each triangle's three corner
 * indices; null once the offset table is full.
 * @param sites the triangles' sites, a triple a vertex
 * @param offsets the three corners' offsets, a triple a vertex each
 * @param triangles how many triangles there are
 * @param table the offset table, filled as offsets are met
 */
function cornersOf(sites: Attribute, offsets: Attribute[], triangles: number, table: number[]): { corners: number[]; indices: Uint32Array<ArrayBuffer> } | null {
  const known = new Map<number, number>();
  const corners: number[] = [];
  const indices = new Uint32Array(new ArrayBuffer(triangles * 12));
  for (let t = 0; t < triangles; t += 1) {
    const v = 3 * t;
    for (let k = 0; k < 3; k += 1) {
      const place = placeOf(table, offsets[k].getX(v), offsets[k].getY(v), offsets[k].getZ(v));
      if (place < 0) return null;
      const site = sites.getComponent(v, k);
      const key = site * MOST_OFFSETS + place;
      let at = known.get(key);
      if (at === undefined) {
        at = corners.length / 2;
        known.set(key, at);
        corners.push(site, place);
      }
      indices[v + k] = at;
    }
  }
  return { corners, indices };
}

/**
 * `geometry`'s followed corners packed (`PackedHull`), or null where it has none, its vertices are not whole triangles in
 * corner order, or it holds more than `MOST_OFFSETS` distinct offsets: such a mesh keeps the per-vertex packing.
 * A corner shared by several triangles is stored once, so an indexed draw computes it once.
 */
export function packHullCorners(geometry: BufferGeometry): PackedHull | null {
  const sites = geometry.getAttribute("faceSites");
  const corner = geometry.getAttribute("corner");
  const offsets = ["offsetA", "offsetB", "offsetC"].map((name) => geometry.getAttribute(name));
  if (!sites || !corner || offsets.some((offset) => !offset) || sites.count % 3 !== 0) return null;
  const triangles = sites.count / 3;
  if (!cornersInOrder(corner, triangles)) return null;
  const table: number[] = [];
  const found = cornersOf(sites, offsets, triangles, table);
  if (!found) return null;
  const count = table.length / 3;
  const data = new Float32Array(new ArrayBuffer((HEADER + 4 * count + found.corners.length) * 4));
  data.set([triangles, count, found.corners.length / 2], 0);
  for (let at = 0; at < count; at += 1) data.set(table.slice(3 * at, 3 * at + 3), HEADER + 4 * at);
  data.set(found.corners, HEADER + 4 * count);
  return { data, indices: found.indices };
}

/** How each surface or line set is packed for WebGPU (`Group.packing`), with followed hulls packed compactly where they can be. */
export interface HullPackings {
  /**
   * `geometry`'s packing: 0 a line set, 1 a surface, 2 a followed hull a vertex at a time, 3 a coloured surface, 4 a
   * followed hull packed by `packHullCorners` (only where `useSites`, as its corners come from the sites alone).
   */
  layoutOf(geometry: BufferGeometry, kind: string, useSites: boolean): number;
  /** The compact corners of a geometry `layoutOf` called 4, handed over once (null after, until it changes). */
  takeCompact(geometry: BufferGeometry): PackedHull | null;
}

/** A fresh set of packings: whether each followed hull packs compactly is decided once a version of it. */
export function hullPackings(): HullPackings {
  const known = new WeakMap<BufferGeometry, { versions: string; data: PackedHull | null; compact: boolean }>();
  const versionsOf = (geometry: BufferGeometry): string =>
    FOLLOWED.map((name) => (geometry.getAttribute(name) as { version?: number } | undefined)?.version ?? 0).join(" ");
  return {
    layoutOf(geometry, kind, useSites) {
      const layout = kind === "lines" ? 0 : geometry.getAttribute("faceSites") ? 2 : geometry.getAttribute("color") ? 3 : 1;
      if (layout !== 2 || !useSites) return layout;
      const versions = versionsOf(geometry);
      let one = known.get(geometry);
      if (!one || one.versions !== versions) {
        const data = packHullCorners(geometry);
        one = { versions, data, compact: data !== null };
        known.set(geometry, one);
      }
      return one.compact ? 4 : 2;
    },
    takeCompact(geometry) {
      const one = known.get(geometry);
      const data = one?.data ?? (one?.compact ? packHullCorners(geometry) : null);
      if (one) one.data = null;
      return data;
    },
  };
}
