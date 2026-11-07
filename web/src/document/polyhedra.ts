/**
 * The one way the page reads a scene's coordination polyhedra, whatever form
 * they arrived in.
 *
 * A document carries them as records (`PolyhedronDocument[]`, every small
 * scene and every scene written before they were packed) or as a
 * `PolyhedronTable` of columns (a large scene). Feature code asks
 * `polyhedraOf(document)` and reads a solid, a face or a vertex by number, so
 * a large scene's polyhedra are never held as an object each.
 */
import type { PolyhedronDocument, PolyhedronTable, SceneDocument } from "../types";
import { packedPolyhedronTable } from "./codec";

export interface Polyhedra {
  readonly length: number;
  /** Whether every solid names the site and cell hop each of its vertices stands on. */
  readonly follows: boolean;
  site(solid: number): number;
  symbol(solid: number): string;
  rule(solid: number): PolyhedronDocument["rule"];
  declined(solid: number): number | undefined;
  faces(solid: number): number;
  /** Corner `which` (0, 1 or 2) of a face, as an index into the solid's own vertices. */
  faceCorner(solid: number, face: number, which: number): number;
  vertex(solid: number, index: number, axis: number): number;
  cornerSite(solid: number, index: number): number;
  /** The cell hop from the corner's site to the vertex, along lattice vector `axis`. */
  cornerHop(solid: number, index: number, axis: number): number;
}

const known = new WeakMap<object, Polyhedra>();
const NONE: PolyhedronDocument[] = [];

export function polyhedraOf(document: Pick<SceneDocument, "polyhedra">): Polyhedra {
  const stored = document.polyhedra ?? NONE;
  let polyhedra = known.get(stored);
  if (!polyhedra) {
    polyhedra = isPolyhedronTable(stored) ? tablePolyhedra(packedPolyhedronTable(stored) ?? stored) : recordPolyhedra(stored);
    known.set(stored, polyhedra);
  }
  return polyhedra;
}

export function isPolyhedronTable(polyhedra: SceneDocument["polyhedra"]): polyhedra is PolyhedronTable {
  return polyhedra !== undefined && !Array.isArray(polyhedra);
}

function recordPolyhedra(records: readonly PolyhedronDocument[]): Polyhedra {
  return {
    length: records.length,
    get follows() {
      return records.every((solid) => solid.corners?.length === solid.vertices.length);
    },
    site: (solid) => records[solid].site,
    symbol: (solid) => records[solid].symbol,
    rule: (solid) => records[solid].rule,
    declined: (solid) => records[solid].declined,
    faces: (solid) => records[solid].faces.length,
    faceCorner: (solid, face, which) => records[solid].faces[face][which],
    vertex: (solid, index, axis) => records[solid].vertices[index][axis],
    cornerSite: (solid, index) => records[solid].corners![index][0],
    cornerHop: (solid, index, axis) => records[solid].corners![index][1 + axis],
  };
}

function tablePolyhedra(table: PolyhedronTable): Polyhedra {
  const vertexAt = (solid: number, index: number) => table.vertexStart[solid] + index;
  return {
    length: table.count,
    follows: table.corners !== undefined,
    site: (solid) => table.site[solid],
    symbol: (solid) => table.symbols[table.symbolOf[solid]],
    rule: (solid) => (table.rules && table.ruleOf ? table.rules[table.ruleOf[solid]] : undefined),
    declined: (solid) => table.declined?.[solid],
    faces: (solid) => table.faceStart[solid + 1] - table.faceStart[solid],
    faceCorner: (solid, face, which) => table.faces[3 * (table.faceStart[solid] + face) + which],
    vertex: (solid, index, axis) => table.vertices[3 * vertexAt(solid, index) + axis],
    cornerSite: (solid, index) => table.corners![4 * vertexAt(solid, index)],
    cornerHop: (solid, index, axis) => table.corners![4 * vertexAt(solid, index) + 1 + axis],
  };
}
