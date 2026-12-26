/**
 * The pieces of one shape as rows for the card: one a sphere, a stretch of a tube, a line, an arrow, a box, an
 * ellipsoid or a triangle, written once when the shape's data arrives. Contract: spec/engine/layers.md, Pieces.
 *
 * A row is `PIECE_TEXELS` texels. An end is three numbers and what they are measured from (`Points`), so a piece fixed
 * to atoms is placed by the card from the positions the atoms are drawn from.
 *
 *   0  first end       1  second end
 *   2  radius, value at either end, the piece's number
 *   3  frame at either end, unused, unused
 *
 * A ribbon has a row a point: the point, its guide, the width the stretch after it begins and ends with, its value and its
 * number, then the two thicknesses, how far it is smoothed, and its `RIBBON` flags. The card reads the rows about it too.
 *
 * A triangle's three corners stand in texels 0 to 2, and its corners' values and its number in texel 3.
 */
import type { Vec3 } from "../../types";
import type { AnchorFrame } from "../marker-types";
import { CARTESIAN, whereAt, type Points } from "./points";
import type { Numeric } from "./resources";

export const PIECE_TEXELS = 4;
export const PIECE_FLOATS = PIECE_TEXELS * 4;
/** What a pixel of a piece solves. */
export type PieceKind = "sphere" | "rod" | "ribbon" | "arrow" | "ellipsoid" | "box" | "triangle";
const KINDS: Record<string, PieceKind> = {
  spheres: "sphere", tube: "rod", ribbon: "ribbon", lines: "rod", arrows: "arrow", ellipsoid: "ellipsoid", box: "box", mesh: "triangle",
};
export const pieceKind = (primitive: { primitive: string }): PieceKind => KINDS[primitive.primitive];

export interface PieceRows {
  readonly kind: PieceKind;
  readonly count: number;
  readonly texels: Float32Array;
  /** Whether any end is a site, so the card has to read the atoms' positions. */
  readonly sited: boolean;
}

/** What a point's row says of its path: whether a point stands before it, after it and after that one; its stretch's section; and which ends of it are seen. */
export const RIBBON = { before: 1, after: 2, beyond: 4, square: 8, start: 16, end: 32 } as const;

type Numbering = (site: number) => number;
/** The categories of a palette by value, in the order of its strip. */
export const paletteIndex = (paint: any): Map<number, number> => new Map(paint.palette.map((entry: any, index: number) => [entry.value, index]));

/** What `primitive`'s rows are written from: its arrays themselves, and the values of its palette. Sizes and colours shared by the whole shape are not in the rows. */
const written = (primitive: any): unknown[] => [pieceKind(primitive), ...pointColumns(primitive).flatMap(({ xyz, where }) => [xyz, where]), isNumbers(primitive.radii) ? primitive.radii : null,
  primitive.sampleFrames, primitive.paths, primitive.segments, primitive.triangles, primitive.widths, primitive.thicknesses, primitive.square, primitive.smooth, primitive.paint?.values, primitive.paint?.palette?.map((entry: any) => entry.value).join()];
/** Whether two shapes have the same rows, told by the arrays they hold and not by reading them. */
export function sameRows(a: any, b: any): boolean {
  const [one, other] = [written(a), written(b)];
  return one.length === other.length && one.every((held, index) => held === other[index]);
}
/** The copies the points of `primitive` that follow their atoms stand in now, or null where none does. */
export function standsIn(primitive: any, home: AnchorFrame["home"]): Int32Array | null {
  const leads = pointColumns(primitive).flatMap(points => points.leads ? [points.leads] : []);
  if (!leads.length || !home) return null;
  const images = new Int32Array(leads.reduce((sum, each) => sum + 3 * each.length, 0));
  let at = 0;
  for (const each of leads) for (let index = 0; index < each.length; index++, at += 3) if (each[index] >= 0) images.set(home(each[index]), at);
  return images;
}
/** Rows of `primitive`, its sites renumbered where the card holds the positions of those alone. */
export function pieceRows(primitive: any, room: (floats: number) => Float32Array = length => new Float32Array(length), numbering?: Numbering, home?: AnchorFrame["home"]): PieceRows {
  const kind = pieceKind(primitive);
  let sited = false;
  const end = (texels: Float32Array, at: number, points: Points, index: number) => {
    const from = index * 3, where = whereAt(points, index);
    texels[at] = points.xyz[from]; texels[at + 1] = points.xyz[from + 1]; texels[at + 2] = points.xyz[from + 2];
    if (where >= 0) sited = true;
    const lead = home ? points.leads?.[index] ?? -1 : -1;
    if (lead >= 0) { const image = home!(lead); texels[at] += image[0]; texels[at + 1] += image[1]; texels[at + 2] += image[2]; }
    texels[at + 3] = where >= 0 && numbering ? numbering(where) : where;
  };
  const paint = primitive.paint, category = paint?.palette ? paletteIndex(paint) : null;
  const value = (index: number): number => !paint ? 0 : category ? category.get(paint.values[index])! : paint.values[index];
  const made = (count: number, write: (texels: Float32Array, at: number, index: number) => void): PieceRows => {
    const texels = room(count * PIECE_FLOATS);
    for (let index = 0, at = 0; index < count; index++, at += PIECE_FLOATS) write(texels, at, index);
    return { kind, count, texels, sited };
  };
  const look = (texels: Float32Array, at: number, radius: number, first: number, last: number, number: number) => {
    texels[at + 8] = radius; texels[at + 9] = first; texels[at + 10] = last; texels[at + 11] = number;
  };
  switch (primitive.primitive) {
    case "spheres": {
      const { centers, radii } = primitive, each = isNumbers(radii);
      return made(centers.count, (texels, at, index) => {
        end(texels, at, centers, index); texels.copyWithin(at + 4, at, at + 4);
        const painted = value(index); look(texels, at, each ? radii[index] : 1, painted, painted, index);
      });
    }
    case "tube": {
      const { points, sampleFrames } = primitive, firsts = stretches(points.count, primitive.paths);
      return made(firsts.length, (texels, at, index) => {
        const first = firsts[index];
        end(texels, at, points, first); end(texels, at + 4, points, first + 1);
        look(texels, at, 1, value(first), value(first + 1), first);
        if (sampleFrames) { texels[at + 12] = sampleFrames[first]; texels[at + 13] = sampleFrames[first + 1]; }
      });
    }
    case "ribbon": {
      const { points, guides, widths, thicknesses, square, smooth, paths = [0] } = primitive;
      const places = new Uint8Array(points.count);
      for (let path = 0; path < paths.length; path++) {
        const from = paths[path], to = paths[path + 1] ?? points.count;
        for (let point = from; point < to; point++) places[point] = (point > from ? RIBBON.before : 0) | (point + 1 < to ? RIBBON.after : 0) | (point + 2 < to ? RIBBON.beyond : 0);
      }
      const size = (sizes: any, at: number): number => isNumbers(sizes) ? sizes[at] : 1;
      /** Whether the section changes at point `at`, so the end of the stretch before it and the start of the one after are seen. */
      const parts = (at: number): boolean => [widths, thicknesses].some(sizes => size(sizes, 2 * at - 1) !== size(sizes, 2 * at)) || (square?.[at - 1] ?? 0) !== (square?.[at] ?? 0);
      return made(points.count, (texels, at, index) => {
        const place = places[index];
        end(texels, at, points, index); end(texels, at + 4, guides, index);
        texels[at + 8] = size(widths, 2 * index); texels[at + 9] = size(widths, 2 * index + 1); texels[at + 10] = value(index); texels[at + 11] = index;
        texels[at + 12] = size(thicknesses, 2 * index); texels[at + 13] = size(thicknesses, 2 * index + 1); texels[at + 14] = smooth?.[index] ?? 0;
        texels[at + 15] = place | (square?.[index] ? RIBBON.square : 0) | (!(place & RIBBON.before) || parts(index) ? RIBBON.start : 0) | (!(place & RIBBON.beyond) || parts(index + 1) ? RIBBON.end : 0);
      });
    }
    case "lines": {
      const { points, segments } = primitive;
      return made(segments.length / 2, (texels, at, index) => {
        const first = segments[index * 2], last = segments[index * 2 + 1];
        end(texels, at, points, first); end(texels, at + 4, points, last); look(texels, at, 1, value(first), value(last), index);
      });
    }
    case "arrows":
      return made(primitive.starts.count, (texels, at, index) => {
        end(texels, at, primitive.starts, index); end(texels, at + 4, primitive.ends, index);
        const painted = value(index); look(texels, at, 1, painted, painted, index);
      });
    case "mesh": {
      const { vertices, triangles } = primitive;
      return made(triangles.length / 3, (texels, at, index) => {
        for (let corner = 0; corner < 3; corner++) {
          end(texels, at + corner * 4, vertices, triangles[index * 3 + corner]);
          texels[at + 12 + corner] = value(triangles[index * 3 + corner]);
        }
        texels[at + 15] = index;
      });
    }
    default:
      return made(1, (texels, at) => {
        end(texels, at, primitive.corner ?? primitive.center, 0); texels.copyWithin(at + 4, at, at + 4); look(texels, at, 1, 0, 0, 0);
      });
  }
}

export const isNumbers = (value: unknown): value is Numeric => Array.isArray(value) || ArrayBuffer.isView(value);

/** The first point of every stretch of a tube: each point but the last of its path. `paths` holds each path's first point. */
export function stretches(points: number, paths?: ArrayLike<number>): Uint32Array {
  const count = paths?.length ?? 1, firsts = new Uint32Array(Math.max(0, points - count));
  for (let path = 0, at = 0; path < count; path++) {
    const from = paths ? paths[path] : 0, to = path + 1 < count ? paths![path + 1] : points;
    for (let point = from; point + 1 < to; point++) firsts[at++] = point;
  }
  return firsts;
}

/** The columns of points a primitive stands on. */
export const pointColumns = (primitive: any): Points[] =>
  ["centers", "points", "guides", "vertices", "starts", "ends", "corner", "center"].map(key => primitive[key]).filter(Boolean);

/**
 * The box in Å every end lies in, and how far apart the ends of any one piece are along each axis of the cell. Read when
 * the rows are made; a piece fixed to atoms is measured where they stand then.
 */
export interface PieceReach { across: Vec3; low: Vec3; high: Vec3 }
const ENDS: Record<PieceKind, number> = { sphere: 1, ellipsoid: 1, box: 1, rod: 2, ribbon: 2, arrow: 2, triangle: 3 };
export function pieceReach(rows: PieceRows, frame: AnchorFrame, inverse: readonly (readonly number[])[]): PieceReach {
  const across: Vec3 = [0, 0, 0], low: Vec3 = [Infinity, Infinity, Infinity], high: Vec3 = [-Infinity, -Infinity, -Infinity];
  const { matrix } = frame, { texels } = rows, ends = ENDS[rows.kind], world = [0, 0, 0], near = [0, 0, 0], far = [0, 0, 0];
  for (let row = 0; row < rows.count; row++) {
    // A ribbon's stretch ends at the point of the next row.
    const stride = rows.kind !== "ribbon" ? 4 : texels[row * PIECE_FLOATS + 15] & RIBBON.after ? PIECE_FLOATS : 0;
    for (let end = 0; end < ends; end++) {
      const at = row * PIECE_FLOATS + end * stride, where = texels[at + 3], x = texels[at], y = texels[at + 1], z = texels[at + 2];
      const site = where >= 0 ? frame.site!(where) : null;
      for (let axis = 0; axis < 3; axis++) {
        world[axis] = where === CARTESIAN ? texels[at + axis] : x * matrix[0][axis] + y * matrix[1][axis] + z * matrix[2][axis] + (site ? site[axis] : 0);
        if (world[axis] < low[axis]) low[axis] = world[axis];
        if (world[axis] > high[axis]) high[axis] = world[axis];
      }
      for (let axis = 0; ends > 1 && axis < 3; axis++) {
        const along = world[0] * inverse[0][axis] + world[1] * inverse[1][axis] + world[2] * inverse[2][axis];
        near[axis] = end ? Math.min(near[axis], along) : along;
        far[axis] = end ? Math.max(far[axis], along) : along;
        across[axis] = Math.max(across[axis], far[axis] - near[axis]);
      }
    }
  }
  return { across, low, high };
}
