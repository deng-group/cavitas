/** Anchored points as columns, so a million of them are arrays and not objects. Contract: spec/engine/layers.md, Anchors. */
import type { Vec3 } from "../../types";
import { resolveAnchor, type Anchor, type AnchorFrame } from "../marker-types";
import type { Numeric } from "./resources";

/** What stands in a point's `where` when it is not a site: a point in the cell's own coordinates, or one in Å. */
export const FRACTIONAL = -1;
export const CARTESIAN = -2;

export interface Points {
  readonly count: number;
  /** Three numbers a point: coordinates, or the lattice shift of a site. */
  readonly xyz: Numeric;
  /** What a point is measured from: `FRACTIONAL`, `CARTESIAN` or its site's index, one for all or one a point. */
  readonly where: number | Numeric;
  /** For each point, the site whose copy in the lattice box it goes with, frame by frame, or -1 where it has an image of its own; none where every point has. */
  readonly leads?: Numeric;
}

export const whereAt = (points: Points, index: number): number => typeof points.where === "number" ? points.where : points.where[index];

export function anchorAt(points: Points, index: number): Anchor {
  const at = index * 3, where = whereAt(points, index), numbers: Vec3 = [points.xyz[at], points.xyz[at + 1], points.xyz[at + 2]];
  return where === CARTESIAN ? { cartesian: numbers } : where === FRACTIONAL ? { fractional: numbers } : { site: where, image: numbers };
}

/** Where one point stands now, in Å. */
export function placeAt(points: Points, index: number, frame: AnchorFrame): Vec3 {
  const lead = points.leads?.[index] ?? -1;
  return resolveAnchor(lead < 0 ? anchorAt(points, index) : { site: whereAt(points, index), image: [...frame.home?.(lead) ?? [0, 0, 0]] as Vec3 }, frame);
}

export function pointsOf(anchors: readonly Anchor[]): Points {
  const xyz = new Float64Array(anchors.length * 3), where = new Float64Array(anchors.length);
  let leads: Float64Array | undefined;
  anchors.forEach((anchor, index) => {
    if ("site" in anchor && !anchor.image) (leads ??= new Float64Array(anchors.length).fill(-1))[index] = anchor.site;
    xyz.set("site" in anchor ? anchor.image ?? [0, 0, 0] : "fractional" in anchor ? anchor.fractional : anchor.cartesian, index * 3);
    where[index] = "site" in anchor ? anchor.site : "fractional" in anchor ? FRACTIONAL : CARTESIAN;
  });
  return { count: anchors.length, xyz, where, ...(leads && { leads }) };
}

const unmoved = new WeakMap<object, Int32Array>();
/** Points at `sites` with no images of their own. */
export function followed(sites: Numeric): Points {
  let xyz = unmoved.get(sites);
  if (!xyz) unmoved.set(sites, xyz = new Int32Array(3 * sites.length));
  return { count: sites.length, xyz, where: sites, leads: sites };
}

/** The first point of the piece each of a shape's points is joined into, or null where every point is a piece by itself. */
function piecesOf(shape: any): ((index: number) => number) | null {
  switch (shape.primitive) {
    case "arrows": return index => index;
    case "tube": case "ribbon": {
      const firsts: Numeric = shape.paths ?? [0], of = new Uint32Array(shape.points.count);
      for (let path = 0; path < firsts.length; path++) of.fill(firsts[path], firsts[path], firsts[path + 1] ?? of.length);
      return index => of[index];
    }
    case "lines": case "mesh": {
      const of = Uint32Array.from({ length: (shape.points ?? shape.vertices).count }, (_, index) => index), ends: Numeric = shape.segments ?? shape.triangles, corners = shape.segments ? 2 : 3;
      const first = (index: number): number => { while (of[index] !== index) index = of[index] = of[of[index]]; return index; };
      for (let at = 0; at < ends.length; at++) {
        const one = first(ends[at - at % corners]), other = first(ends[at]);
        of[Math.max(one, other)] = Math.min(one, other);
      }
      return first;
    }
    default: return null;
  }
}
/** Give the points of `shape` that are joined into one piece one lead, the first of them: a line whose ends each took a copy of their own would cross the cell. */
export function join(shape: any): void {
  const keys = ["points", "guides", "vertices", "starts", "ends"].filter(key => shape[key]?.leads), first = keys.length ? piecesOf(shape) : null;
  if (!first) return;
  const led = new Map<number, number>();
  for (const key of keys) {
    const points: Points = shape[key], leads = Float64Array.from(points.leads!);
    for (let index = 0; index < leads.length; index++) if (leads[index] >= 0) {
      const piece = first(index);
      if (!led.has(piece)) led.set(piece, leads[index]);
      leads[index] = led.get(piece)!;
    }
    shape[key] = { ...points, leads };
  }
}

/** The sites a set of points names, each once. */
export function sitesNamed(points: Points): number[] {
  if (typeof points.where === "number") return points.where >= 0 && points.count ? [points.where] : [];
  const named = new Set<number>();
  for (let index = 0; index < points.count; index++) if (points.where[index] >= 0) named.add(points.where[index]);
  return [...named];
}
