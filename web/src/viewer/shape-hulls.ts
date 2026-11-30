
import type { Cell, Mat3, PartStyleDocument, SceneDocument, Settings, Vec3 } from "../types";

import { add, cellOffset } from "../lib/math";
import { polyhedraOf, type Polyhedra } from "../document/polyhedra";
import { siteHomes } from "./origin";

/**
 * One hull, ready to be drawn: flat-shaded triangles in one colour and strength.
 *
 * The corners are written out once per face rather than shared between the
 * faces meeting at them. A shared corner carries one normal, which a renderer
 * takes as the mean of the faces around it, and a polyhedron shaded that way
 * loses the very thing it is drawn for: its edges. Three vertices per triangle
 * is a few hundred floats for an octahedron and keeps every face flat and
 * distinct.
 */
export interface HullMesh {
  color: string;
  opacity: number;
  /** `3 × 3` floats per triangle, flat. */
  positions: Float32Array;
  normals: Float32Array;
  /**
   * "both" for a mesh placed by hand (`placed-shapes.ts`): an open or folded sheet has no outside, so both sides are
   * drawn, each lit by the normal turned towards the eye, and a translucent one is drawn back to front.
   */
  sides?: "both";
  /** `3` floats (RGB, 0–1) per vertex, in place of `color`, blended across each triangle. */
  colors?: Float32Array;
  /** Where each triangle's corners stand, for a hull that follows the played frame. */
  follow?: HullFollow;
  /** Each drawn cell's index and its vertices' range, for a frame that draws only the cells near home (`gpu/near-rows.ts`). */
  cells?: { index: readonly number[]; start: number; count: number }[];
}

/**
 * Per vertex, the three sites of its triangle and each one's offset from its
 * site, and which of the three the vertex is: the shader reads the sites'
 * positions for the frame on screen and rebuilds the face and its normal.
 */
export interface HullFollow {
  sites: Float32Array;
  offsets: [Float32Array, Float32Array, Float32Array];
  corner: Float32Array;
}

/**
 * The coordination polyhedra as meshes, one per colour and strength.
 *
 * A polyhedron is attached to a site, so a copy of it in a neighbouring cell is
 * the same hull plus that cell's offset — the arithmetic every repeated atom
 * already goes through — and it fades with the cell it stands in, so the
 * lattice recedes as one picture. Nothing here depends on a guest pose: a guest
 * is never a node, so the hulls stand while a pose is being typed.
 *
 * A solid whose centre atom is in a part takes that part's `polyhedraColor`
 * before the scene's `polyhedraColor` and its element's colour, and is left out
 * when the part says `polyhedra: false`; every copy of the site answers alike.
 *
 * Every solid that agrees on a colour and a strength is gathered into one mesh.
 * A framework has few distinct node elements and cells fade to two strengths,
 * so what is left is a handful of meshes however far the lattice is repeated.
 */
export function hullMeshes(
  document: SceneDocument,
  settings: Settings,
  cells: Cell[],
  colorOf: (symbol: string) => string,
): HullMesh[] {
  const polyhedra = polyhedraOf(document);
  if (!settings.showPolyhedra || !polyhedra.length) return [];

  const partStyles = new Map<number, PartStyleDocument>();
  for (const part of document.parts ?? []) {
    if (part.style) for (const site of part.sites) partStyles.set(site, part.style);
  }
  const drawn = (solid: number): boolean => partStyles.get(polyhedra.site(solid))?.polyhedra !== false;
  const colors = new Map<string, string>();
  const colorFor = (solid: number): string => {
    const partColor = partStyles.get(polyhedra.site(solid))?.polyhedraColor;
    if (partColor) return partColor;
    if (settings.polyhedraColor) return settings.polyhedraColor;
    const symbol = polyhedra.symbol(solid);
    let color = colors.get(symbol);
    if (color === undefined) colors.set(symbol, (color = colorOf(symbol)));
    return color;
  };
  const strengths = cells.map((cell) => Math.min(1, Math.max(0, settings.polyhedraOpacity * cell.opacity)));
  const triangles = new Map<string, { color: string; opacity: number; count: number }>();
  strengths.forEach((opacity) => {
    if (opacity <= 0) return;
    for (let solid = 0; solid < polyhedra.length; solid += 1) {
      if (!drawn(solid)) continue;
      const color = colorFor(solid);
      const key = `${color} ${opacity}`;
      const gathered = triangles.get(key) ?? { color, opacity, count: 0 };
      gathered.count += polyhedra.faces(solid);
      triangles.set(key, gathered);
    }
  });

  const meshes = new Map<string, HullFill>();
  for (const [key, { color, opacity, count }] of triangles) {
    if (!count) continue;
    const floats = 9 * count;
    meshes.set(key, {
      mesh: {
        color,
        opacity,
        positions: new Float32Array(floats),
        normals: new Float32Array(floats),
        follow: polyhedra.follows
          ? { sites: new Float32Array(floats), offsets: [0, 1, 2].map(() => new Float32Array(floats)) as HullFollow["offsets"], corner: new Float32Array(3 * count) }
          : undefined,
      },
      vertex: 0,
    });
  }
  const homes = siteHomes(document, settings);
  cells.forEach((cell, at) => {
    if (strengths[at] <= 0) return;
    const starts = new Map<HullFill, number>();
    for (const fill of meshes.values()) starts.set(fill, fill.vertex);
    for (let solid = 0; solid < polyhedra.length; solid += 1) {
      if (!drawn(solid)) continue;
      const fill = meshes.get(`${colorFor(solid)} ${strengths[at]}`);
      if (!fill) continue;
      const offset = homes ? add(cell.offset, homeOffset(document, homes, polyhedra.site(solid))) : cell.offset;
      addHull(fill, polyhedra, solid, offset, document.lattice.matrix);
    }
    for (const [fill, start] of starts) {
      if (fill.vertex > start) (fill.mesh.cells ??= []).push({ index: cell.index, start, count: fill.vertex - start });
    }
  });
  return [...meshes.values()].map((fill) => fill.mesh);
}

export function homeOffset(document: SceneDocument, homes: readonly number[][], site: number): Vec3 {
  return cellOffset(document.lattice.matrix, homes[site] as unknown as Vec3);
}

/** A mesh being written, and the next of its vertices to write. */
export interface HullFill {
  mesh: HullMesh;
  vertex: number;
}

/**
 * One solid's faces, three vertices each, into `fill`: where each corner
 * stands and the face's normal, and for a hull that follows the played frame,
 * the sites of the face's corners and each one's offset from its site.
 */
export function addHull(fill: HullFill, polyhedra: Polyhedra, solid: number, offset: Vec3, matrix: Mat3): void {
  const { positions, normals, follow } = fill.mesh;
  const point = (index: number): Vec3 => [0, 1, 2].map((axis) => polyhedra.vertex(solid, index, axis) + offset[axis]) as Vec3;
  for (let face = 0; face < polyhedra.faces(solid); face += 1) {
    const indices = [0, 1, 2].map((which) => polyhedra.faceCorner(solid, face, which));
    const corners = indices.map(point);
    const normal = faceNormal(corners[0], corners[1], corners[2]);
    const shifts = follow
      ? indices.map((index) => add(cellOffset(matrix, [0, 1, 2].map((axis) => polyhedra.cornerHop(solid, index, axis)) as Vec3), offset))
      : [];
    for (let corner = 0; corner < 3; corner += 1) {
      const at = 3 * fill.vertex;
      positions.set(corners[corner], at);
      normals.set(normal, at);
      if (follow) {
        indices.forEach((index, which) => {
          follow.sites[at + which] = polyhedra.cornerSite(solid, index);
          follow.offsets[which].set(shifts[which], at);
        });
        follow.corner[fill.vertex] = corner;
      }
      fill.vertex += 1;
    }
  }
}

/** The unit normal of one triangle, in the winding the document sends it in. */
export function faceNormal(first: Vec3, second: Vec3, third: Vec3): Vec3 {
  const u = [0, 1, 2].map((axis) => second[axis] - first[axis]) as Vec3;
  const v = [0, 1, 2].map((axis) => third[axis] - first[axis]) as Vec3;
  const normal: Vec3 = [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const length = Math.hypot(normal[0], normal[1], normal[2]);
  return length > 0 ? (normal.map((value) => value / length) as Vec3) : [0, 0, 1];
}