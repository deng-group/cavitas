import type { VolumeDocument } from "../../types";
import { densityValues } from "../volume";

export interface Ranges { voxels: Float32Array<ArrayBuffer>; bricks: Float32Array<ArrayBuffer>; size: [number, number, number]; voxelKey: object; brickKey: object }
export type ScalarSpan = [number[], number[]];
const cached = new WeakMap<VolumeDocument, Ranges>();
const sampled = new WeakMap<Float32Array<ArrayBuffer>, Map<string, Ranges>>();
/** Exact corner extrema bound every linear simplex, also across the periodic seam. */
export function densityRanges(record: VolumeDocument): Ranges {
  let held = cached.get(record);
  if (held) return held;
  const shape = record.grid!, values = densityValues(record);
  held = scalarRanges(values, shape);
  cached.set(record, held);
  return held;
}

/** Acceleration belongs to each immutable prepared scalar level, not to a camera or threshold. */
export function scalarRanges(values: Float32Array<ArrayBuffer>, shape: readonly number[]): Ranges {
  const key = shape.join(",");
  let held = sampled.get(values)?.get(key);
  if (held) return held;
  const size = shape.map(n => Math.ceil(n / 4)) as [number, number, number];
  const voxels = new Float32Array(values.length * 2), bricks = new Float32Array(size[0] * size[1] * size[2] * 2);
  const at = (x: number, y: number, z: number) => ((x % shape[0]) * shape[1] + y % shape[1]) * shape[2] + z % shape[2];
  for (let x = 0; x < shape[0]; x++) for (let y = 0; y < shape[1]; y++) for (let z = 0; z < shape[2]; z++) {
    let low = Infinity, high = -Infinity;
    for (let corner = 0; corner < 8; corner++) {
      const v = values[at(x + (corner & 1), y + ((corner >> 1) & 1), z + ((corner >> 2) & 1))];
      low = Math.min(low, v); high = Math.max(high, v);
    }
    const offset = at(x, y, z) * 2; voxels[offset] = low; voxels[offset + 1] = high;
  }
  for (let x = 0; x < size[0]; x++) for (let y = 0; y < size[1]; y++) for (let z = 0; z < size[2]; z++) {
    let low = Infinity, high = -Infinity;
    for (let i = x * 4; i < Math.min(shape[0], (x + 1) * 4); i++)
      for (let j = y * 4; j < Math.min(shape[1], (y + 1) * 4); j++)
        for (let k = z * 4; k < Math.min(shape[2], (z + 1) * 4); k++) {
          const p = at(i, j, k) * 2; low = Math.min(low, voxels[p]); high = Math.max(high, voxels[p + 1]);
        }
    const p = ((x * size[1] + y) * size[2] + z) * 2; bricks[p] = low; bricks[p + 1] = high;
  }
  held = { voxels, bricks, size, voxelKey: {}, brickKey: {} };
  let fields = sampled.get(values);
  if (!fields) sampled.set(values, fields = new Map());
  fields.set(key, held); return held;
}

/** Bound coarse crossings from the already prepared corner ranges, without extracting triangles. */
export function scalarSpans(ranges: Ranges, shape: readonly number[], origin: readonly number[], thresholds: readonly number[]): ScalarSpan[] {
  return thresholds.map<ScalarSpan>(threshold => {
    const value = Math.fround(threshold), low = [1, 1, 1], high = [0, 0, 0];
    let found = false;
    for (let x = 0; x < shape[0]; x++) for (let y = 0; y < shape[1]; y++) for (let z = 0; z < shape[2]; z++) {
      const at = ((x * shape[1] + y) * shape[2] + z) * 2;
      if (value < ranges.voxels[at] || value > ranges.voxels[at + 1]) continue;
      found = true;
      for (let a = 0; a < 3; a++) {
        const position = origin[a] + [x, y, z][a] / shape[a];
        const start = ((position % 1) + 1) % 1, end = start + 1 / shape[a];
        if (start < 2e-5 || end > 1 - 2e-5) { low[a] = 0; high[a] = 1; }
        else { low[a] = Math.min(low[a], start - 2e-5); high[a] = Math.max(high[a], end + 2e-5); }
      }
    }
    return found ? [low, high] : [[0, 0, 0], [0, 0, 0]];
  });
}
