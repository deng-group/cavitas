/** Where a ray through a pixel of the canvas meets a ball, a rod or a triangle, and what a cut keeps of it (`covering.ts`). */
import type { Vec3 } from "../types";

/** The camera as the rays need it: canvas CSS pixels, and the half extents (orthographic, Å) or half tangents (perspective). */
export interface CoverCamera {
  ortho: boolean;
  width: number;
  height: number;
  halfWidth: number;
  halfHeight: number;
}

export type Solid =
  | { form: "ball"; at: Vec3; radius: number }
  | { form: "rod"; from: Vec3; to: Vec3; radius: number }
  /** Triangles; `closed` round a body, whose inside a cut shows flat, and `within` the box they lie in, where that is known before they are made. */
  | { form: "mesh"; readonly corners: Float64Array; closed?: boolean; within?: [Vec3, Vec3] };

/** A plane in camera space that cuts a layer's piece: what is kept lies where `normal` · point is at most `level`. */
export interface Cut { normal: Vec3; level: number }

export type Box = { left: number; top: number; right: number; bottom: number };

export function rayAt(camera: CoverCamera, column: number, row: number, origin: number[], direction: number[]): void {
  const x = (2 * (column + 0.5)) / camera.width - 1;
  const y = 1 - (2 * (row + 0.5)) / camera.height;
  if (camera.ortho) {
    origin[0] = x * camera.halfWidth; origin[1] = y * camera.halfHeight; origin[2] = 0;
    direction[0] = 0; direction[1] = 0; direction[2] = -1;
  } else {
    origin[0] = 0; origin[1] = 0; origin[2] = 0;
    direction[0] = x * camera.halfWidth; direction[1] = y * camera.halfHeight; direction[2] = -1;
  }
}

/** Depth along the camera's axis of the nearest surface of `solid` on the ray, or Infinity. */
export function sphereDepth(o: number[], d: number[], at: Vec3, radius: number): number {
  const ox = o[0] - at[0], oy = o[1] - at[1], oz = o[2] - at[2];
  const a = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
  const b = ox * d[0] + oy * d[1] + oz * d[2];
  const c = ox * ox + oy * oy + oz * oz - radius * radius;
  const h = b * b - a * c;
  if (h < 0) return Infinity;
  const t = (-b - Math.sqrt(h)) / a;
  return t > 0 ? -(o[2] + t * d[2]) : Infinity;
}

export function rodDepth(o: number[], d: number[], from: Vec3, to: Vec3, radius: number): number {
  const length = Math.hypot(d[0], d[1], d[2]);
  const rx = d[0] / length, ry = d[1] / length, rz = d[2] / length;
  const bx = to[0] - from[0], by = to[1] - from[1], bz = to[2] - from[2];
  const ax = o[0] - from[0], ay = o[1] - from[1], az = o[2] - from[2];
  const baba = bx * bx + by * by + bz * bz;
  const bard = bx * rx + by * ry + bz * rz;
  const baoa = bx * ax + by * ay + bz * az;
  const rdoa = rx * ax + ry * ay + rz * az;
  const oaoa = ax * ax + ay * ay + az * az;
  const a = baba - bard * bard;
  let t = Infinity;
  if (a > 1e-12 * baba) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - radius * radius * baba;
    const h = b * b - a * c;
    if (h < 0) return Infinity;
    const body = (-b - Math.sqrt(h)) / a;
    const along = baoa + body * bard;
    if (along > 0 && along < baba && body > 0) t = body;
  }
  if (t === Infinity) {
    for (const end of [from, to]) {
      const ex = o[0] - end[0], ey = o[1] - end[1], ez = o[2] - end[2];
      const b = rx * ex + ry * ey + rz * ez;
      const h = b * b - (ex * ex + ey * ey + ez * ez - radius * radius);
      if (h < 0) continue;
      const cap = -b - Math.sqrt(h);
      if (cap > 0 && cap < t) t = cap;
    }
  }
  return t === Infinity ? Infinity : -(o[2] + t * rz);
}

export function triangleDepth(o: number[], d: number[], corners: Float64Array, at: number): number {
  const v0x = corners[at], v0y = corners[at + 1], v0z = corners[at + 2];
  const e1x = corners[at + 3] - v0x, e1y = corners[at + 4] - v0y, e1z = corners[at + 5] - v0z;
  const e2x = corners[at + 6] - v0x, e2y = corners[at + 7] - v0y, e2z = corners[at + 8] - v0z;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-12) return Infinity;
  const inverse = 1 / det;
  const tx = o[0] - v0x, ty = o[1] - v0y, tz = o[2] - v0z;
  const u = (tx * px + ty * py + tz * pz) * inverse;
  if (u < 0 || u > 1) return Infinity;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inverse;
  if (v < 0 || u + v > 1) return Infinity;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inverse;
  return t > 0 ? -(o[2] + t * d[2]) : Infinity;
}

/** The canvas pixels a camera-space box could reach, or null where it stands at or behind a perspective camera. */
export function boxOf(camera: CoverCamera, low: Vec3, high: Vec3): Box | null {
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (let corner = 0; corner < 8; corner += 1) {
    const x = corner & 1 ? high[0] : low[0];
    const y = corner & 2 ? high[1] : low[1];
    const z = corner & 4 ? high[2] : low[2];
    let nx: number, ny: number;
    if (camera.ortho) {
      nx = x / camera.halfWidth;
      ny = y / camera.halfHeight;
    } else {
      if (z >= -1e-6) return null;
      nx = x / (-z * camera.halfWidth);
      ny = y / (-z * camera.halfHeight);
    }
    const column = ((nx + 1) / 2) * camera.width;
    const row = ((1 - ny) / 2) * camera.height;
    left = Math.min(left, column); right = Math.max(right, column);
    top = Math.min(top, row); bottom = Math.max(bottom, row);
  }
  return { left: Math.floor(left) - 1, right: Math.ceil(right) + 1, top: Math.floor(top) - 1, bottom: Math.ceil(bottom) + 1 };
}

/** The depths between which every cut keeps a ray, whose direction goes one deeper a step. */
export function keptAlong(origin: number[], direction: number[], cuts: readonly Cut[]): { enter: number; leave: number } {
  let enter = -Infinity, leave = Infinity;
  for (const { normal, level } of cuts) {
    const side = normal[0] * origin[0] + normal[1] * origin[1] + normal[2] * origin[2] - level;
    const rate = normal[0] * direction[0] + normal[1] * direction[1] + normal[2] * direction[2];
    if (Math.abs(rate) < 1e-9) { if (side > 0) leave = -Infinity; }
    else if (rate > 0) leave = Math.min(leave, -side / rate);
    else enter = Math.max(enter, -side / rate);
  }
  return { enter, leave };
}
/** Whether a ball or a rod holds a point. */
export function holds(solid: Exclude<Solid, { form: "mesh" }>, point: Vec3): boolean {
  if (solid.form === "ball") return Math.hypot(...point.map((value, axis) => value - solid.at[axis])) <= solid.radius;
  const line = solid.to.map((value, axis) => value - solid.from[axis]), off = point.map((value, axis) => value - solid.from[axis]);
  const share = Math.min(1, Math.max(0, line.reduce((sum, value, axis) => sum + value * off[axis], 0) / Math.max(1e-12, line.reduce((sum, value) => sum + value * value, 0))));
  return Math.hypot(...off.map((value, axis) => value - share * line[axis])) <= solid.radius;
}
