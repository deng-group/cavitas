/**
 * The cut plane: a plane through the lattice box at any angle, past which no
 * atom is drawn (`spec/rendering/cut-plane.md`).
 *
 * The plane is the lattice plane (h k l), its normal `n = h a* + k b* + l c*`
 * made unit, standing `distance` angstroms along `n` from the centre of the
 * drawn box, so it moves with the box. An atom whose centre is past it on the
 * side `n` points to is hidden; a bond is drawn only between two drawn atoms,
 * so none reaches a hidden one.
 */
import { add, apply, cellOffset, rotationAbout, scale } from "../lib/math";
import type { Cell, LatticeDocument, Mat3, Settings, SitePoints, Vec3 } from "../types";
import type { Entry } from "./drawn";
import { drawnBox } from "./fade";
import { cellOrigin } from "./origin";

export type CutSettings = NonNullable<Settings["cut"]>;

export interface Plane {
  normal: Vec3;
  /** The plane's point nearest the box centre. */
  point: Vec3;
  centre: Vec3;
  /** Half the box's depth along the normal: how far the plane can stand from the centre and still cut it. */
  reach: number;
  /** The drawn box's eight corners, for the sheet. */
  corners: Vec3[];
}

/** Indices up to this are what Shift snaps a turned plane to. */
const SNAP_INDEX = 3;
/** On the plane counts as kept, to this many angstroms. */
const ON_PLANE = 1e-9;

const dot = (first: readonly number[], second: readonly number[]) =>
  first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
const unit = (vector: Vec3): Vec3 => scale(vector, 1 / Math.hypot(...vector));

/** The unit normal of the lattice plane (h k l). */
export function cutNormal(inverse: Mat3, hkl: readonly number[]): Vec3 {
  return unit(apply(inverse, hkl as Vec3));
}

/** The plane's indices for a normal, scaled so the largest is 1, to three decimals. */
export function hklOf(matrix: Mat3, normal: Vec3): Vec3 {
  const raw = apply(matrix, normal);
  const largest = Math.max(...raw.map(Math.abs));
  return raw.map((value) => Math.round((value / largest) * 1000) / 1000 + 0) as Vec3;
}

/** The lattice plane with indices up to `SNAP_INDEX` whose normal is nearest `normal`. */
export function snappedHkl(lattice: LatticeDocument, normal: Vec3): Vec3 {
  let best: Vec3 = [0, 0, 1];
  let closest = -Infinity;
  for (let h = -SNAP_INDEX; h <= SNAP_INDEX; h++) for (let k = -SNAP_INDEX; k <= SNAP_INDEX; k++) for (let l = -SNAP_INDEX; l <= SNAP_INDEX; l++) {
    if (!h && !k && !l) continue;
    const along = dot(cutNormal(lattice.inverse, [h, k, l]), normal);
    // The lowest indices win a tie, so (1 1 0) is chosen over (2 2 0).
    if (along > closest + 1e-12) {
      closest = along;
      best = [h, k, l];
    }
  }
  return best;
}

/** `normal` turned by `radians` about `axis`. */
export function turned(normal: Vec3, axis: Vec3, radians: number): Vec3 {
  return unit(apply(rotationAbout(unit(axis), radians), normal));
}

/** The plane the setting asks for, in the box the cells and the lattice box make, or null for no cut. */
export function planeOf(lattice: LatticeDocument, settings: Pick<Settings, "cut" | "window">, cells: readonly Cell[]): Plane | null {
  const cut = settings.cut;
  if (!cut || !cells.length) return null;
  const { lower, upper } = drawnBox(cells as Cell[], cellOrigin(settings));
  const centre = cellOffset(lattice.matrix, lower.map((low, axis) => (low + upper[axis]) / 2) as Vec3);
  const normal = cutNormal(lattice.inverse, cut.hkl);
  const edges = [0, 1, 2].map((axis) => scale(lattice.matrix[axis] as Vec3, upper[axis] - lower[axis]));
  const corners: Vec3[] = [];
  for (let x = 0; x < 2; x++) for (let y = 0; y < 2; y++) for (let z = 0; z < 2; z++) {
    corners.push(cellOffset(lattice.matrix, [x ? upper[0] : lower[0], y ? upper[1] : lower[1], z ? upper[2] : lower[2]]));
  }
  return {
    normal,
    point: add(centre, scale(normal, cut.distance)),
    centre,
    reach: edges.reduce((sum, edge) => sum + Math.abs(dot(edge, normal)), 0) / 2,
    corners,
  };
}

/** Whether a point is kept: on the plane, or on the side the normal points away from. */
export function kept(plane: Plane, point: readonly number[]): boolean {
  return (point[0] - plane.point[0]) * plane.normal[0] + (point[1] - plane.point[1]) * plane.normal[1] +
    (point[2] - plane.point[2]) * plane.normal[2] <= ON_PLANE;
}

/** The entries the plane keeps, each at `coordinates[site]` plus its offset. */
export function keptEntries(plane: Plane | null, entries: Entry[], coordinates: SitePoints): Entry[] {
  if (!plane) return entries;
  return entries.filter((entry) => {
    const at = coordinates.at(entry.site)!;
    return kept(plane, [at[0] + entry.offset[0], at[1] + entry.offset[1], at[2] + entry.offset[2]]);
  });
}

/** The twelve edges of a box, by the corner indices `planeOf` writes (x, y, z bits high to low). */
const BOX_EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]] as const;

/** Where the plane crosses the drawn box: a convex polygon, in order round its middle; empty when it misses. */
export function planePolygon(plane: Plane): Vec3[] {
  const side = plane.corners.map((corner) => dot(corner, plane.normal) - dot(plane.point, plane.normal));
  const points: Vec3[] = [];
  for (const [from, to] of BOX_EDGES) {
    if ((side[from] > 0) === (side[to] > 0)) continue;
    const share = side[from] / (side[from] - side[to]);
    points.push(add(plane.corners[from], scale(add(plane.corners[to], scale(plane.corners[from], -1)), share)));
  }
  if (points.length < 3) return [];
  const middle = scale(points.reduce(add), 1 / points.length);
  const across = unit(add(points[0], scale(middle, -1)));
  const up: Vec3 = [
    plane.normal[1] * across[2] - plane.normal[2] * across[1],
    plane.normal[2] * across[0] - plane.normal[0] * across[2],
    plane.normal[0] * across[1] - plane.normal[1] * across[0],
  ];
  const angle = (point: Vec3) => {
    const from = add(point, scale(middle, -1));
    return Math.atan2(dot(from, up), dot(from, across));
  };
  return points.sort((first, second) => angle(first) - angle(second));
}
