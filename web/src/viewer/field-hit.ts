/** Where a line of sight first crosses a level surface that a layer draws. Contract: spec/engine/layers.md, What is under a point. */
import type { Cell, LatticeDocument, Vec3 } from "../types";
import type { Plane } from "./cut-plane";

/** A surface a line of sight meets, `away` along it. */
export interface SurfaceMet { layer: string; shape: string; away: number; seeThrough: boolean }

export interface FieldDrawn {
  field: { shape: readonly number[]; values: ArrayLike<number> };
  /** The next frame's, and how far the picture is on the way to it. */
  next: { shape: readonly number[]; values: ArrayLike<number> } | undefined;
  across: number;
  level: number;
}
/** Steps along a voxel's shortest way, so that a surface thinner than a sample is not stepped over. */
const STEPS_A_SAMPLE = 3;

/** The grid's value at a place in the cell's own coordinates, between its samples, which stand at `(index + 0.5) / size` and repeat with the cell. */
function sampled({ shape: [a, b, c], values }: FieldDrawn["field"], x: number, y: number, z: number): number {
  const u = x * a - 0.5, v = y * b - 0.5, w = z * c - 0.5, i = Math.floor(u), j = Math.floor(v), k = Math.floor(w);
  const wrap = (index: number, size: number) => ((index % size) + size) % size;
  let sum = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const di = corner & 1, dj = (corner >> 1) & 1, dk = corner >> 2;
    const share = (di ? u - i : 1 - u + i) * (dj ? v - j : 1 - v + j) * (dk ? w - k : 1 - w + k);
    if (share) sum += share * values[(wrap(i + di, a) * b + wrap(j + dj, b)) * c + wrap(k + dk, c)];
  }
  return sum;
}

/** How far along the ray from `from` the surface is first met in one of `cells`, on the side the cut plane keeps; null where it is not. */
export function crossing(drawn: FieldDrawn, lattice: LatticeDocument, cells: readonly Cell[], origin: readonly number[], plane: Plane | null, from: Vec3, ray: readonly number[]): number | null {
  const { inverse } = lattice, turned = (point: readonly number[]) => [0, 1, 2].map((axis) => point[0] * inverse[0][axis] + point[1] * inverse[1][axis] + point[2] * inverse[2][axis]);
  const at = turned(from), along = turned(ray), { field, next, across, level } = drawn;
  const value = (far: number) => {
    const [x, y, z] = at.map((start, axis) => start + far * along[axis]);
    const here = sampled(field, x, y, z);
    return (next && across ? here + across * (sampled(next, x, y, z) - here) : here) - level;
  };
  const step = 1 / (STEPS_A_SAMPLE * Math.max(...along.map((share, axis) => Math.abs(share) * field.shape[axis])));
  let nearest: number | null = null;
  for (const cell of cells) {
    let enter = 0, leave = nearest ?? Infinity;
    const bound = (start: number, share: number, low: number, high: number) => {
      if (!share) { if (start < low || start > high) leave = -Infinity; return; }
      const [one, other] = [(low - start) / share, (high - start) / share];
      enter = Math.max(enter, Math.min(one, other));
      leave = Math.min(leave, Math.max(one, other));
    };
    for (let axis = 0; axis < 3; axis += 1) bound(at[axis], along[axis], origin[axis] + cell.index[axis], origin[axis] + cell.index[axis] + 1);
    if (plane) {
      const dot = (one: readonly number[], other: readonly number[]) => one[0] * other[0] + one[1] * other[1] + one[2] * other[2];
      bound(dot(from, plane.normal) - dot(plane.point, plane.normal), dot(ray, plane.normal), -Infinity, 0);
    }
    if (!(leave > enter)) continue;
    let far = enter, before = value(far);
    while (far < leave) {
      const to = Math.min(leave, far + step), now = value(to);
      if (before < 0 !== now < 0) {
        let low = far, high = to;
        for (let turn = 0; turn < 24; turn += 1) {
          const middle = (low + high) / 2;
          if (value(middle) < 0 === before < 0) low = middle; else high = middle;
        }
        nearest = high;
        break;
      }
      far = to;
      before = now;
    }
  }
  return nearest;
}
