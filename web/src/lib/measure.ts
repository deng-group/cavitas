import type { CellIndex, LatticeDocument, Vec3 } from "../types";
import { shortest } from "../viewer/step";

/**
 * Distance, angle and dihedral between picked atoms, as ASE's GUI, PyMOL and
 * Mol* read them: two atoms give a distance, three the angle at the middle
 * one, four the dihedral about the middle two, always in the order picked.
 *
 * Every function here takes points and returns numbers; where the points come
 * from (which frame, which drawn copy) is the caller's business.
 */

function minus(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function dot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function length(a: Vec3): number {
  return Math.sqrt(dot(a, a));
}

/** Below this a leg or a plane's normal is taken to be nothing, in Å or Å². */
const DEGENERATE = 1e-9;

const DEGREES = 180 / Math.PI;

export function distance(a: Vec3, b: Vec3): number {
  return length(minus(a, b));
}

/** The angle a–b–c at b, in degrees; NaN when a leg has no length. */
export function angle(a: Vec3, b: Vec3, c: Vec3): number {
  const first = minus(a, b);
  const second = minus(c, b);
  const scale = length(first) * length(second);
  if (scale < DEGENERATE) return Number.NaN;
  return Math.acos(Math.max(-1, Math.min(1, dot(first, second) / scale))) * DEGREES;
}

/**
 * The dihedral a–b–c–d about b–c, in degrees, in (−180, 180].
 *
 * The IUPAC sign: positive when, looking down b→c, the far bond c–d is turned
 * clockwise from the near one a–b. NaN when three of the points are in a line,
 * because there is then no plane to measure the turn from.
 */
export function dihedral(a: Vec3, b: Vec3, c: Vec3, d: Vec3): number {
  const b1 = minus(b, a);
  const b2 = minus(c, b);
  const b3 = minus(d, c);
  const n1 = cross(b1, b2);
  const n2 = cross(b2, b3);
  const axis = length(b2);
  if (length(n1) < DEGENERATE || length(n2) < DEGENERATE || axis < DEGENERATE) return Number.NaN;
  const value = Math.atan2(axis * dot(b1, n2), dot(n1, n2)) * DEGREES;
  return value === -180 ? 180 : value;
}

/** Whether the lattice is a real cell rather than a molecule's placeholder. */
export function periodic(lattice: LatticeDocument): boolean {
  return lattice.volume > DEGENERATE;
}

/**
 * The shortest distance between two atoms through the cell's images, and the
 * whole-cell shift that gives it: `b` moved by `shift` lattice vectors is the
 * image of `b` nearest `a`.
 */
export function nearestImage(a: Vec3, b: Vec3, lattice: LatticeDocument): { distance: number; shift: CellIndex } {
  const way = shortest(lattice.matrix, lattice.inverse, a, b);
  const moved = minus([a[0] + way[0], a[1] + way[1], a[2] + way[2]], b);
  const shift = [0, 1, 2].map((column) =>
    Math.round(dot(moved, [lattice.inverse[0][column], lattice.inverse[1][column], lattice.inverse[2][column]])),
  ) as CellIndex;
  return { distance: length(way), shift };
}

export interface Measurement {
  kind: "distance" | "angle" | "dihedral";
  /** Å for a distance, degrees otherwise; NaN when the points cannot give one. */
  value: number;
  /** For a distance in a periodic cell: the nearest image, when it is shorter. */
  nearest?: { distance: number; shift: CellIndex };
}

/** How much shorter the nearest image must be, in Å, to be worth saying. */
const IMAGE_MATTERS = 1e-3;

/** What two, three or four points measure, in the order given; null for any other count. */
export function measure(points: readonly Vec3[], lattice: LatticeDocument): Measurement | null {
  const [a, b, c, d] = points;
  if (points.length === 2) {
    const value = distance(a, b);
    if (!periodic(lattice)) return { kind: "distance", value };
    const nearest = nearestImage(a, b, lattice);
    return value - nearest.distance > IMAGE_MATTERS ? { kind: "distance", value, nearest } : { kind: "distance", value };
  }
  if (points.length === 3) return { kind: "angle", value: angle(a, b, c) };
  if (points.length === 4) return { kind: "dihedral", value: dihedral(a, b, c, d) };
  return null;
}

/** A measurement as the tab and the scene write it: `1.234 Å`, `104.50°`. */
export function formatMeasurement(measurement: Measurement): string {
  if (!Number.isFinite(measurement.value)) return "undefined (in a line)";
  if (measurement.kind === "distance") return `${measurement.value.toFixed(3)} Å`;
  return `${measurement.value.toFixed(2)}°`;
}
