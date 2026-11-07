import type { RegionFrame, RegionVolume } from "./region-types";
import { drawnLabels, fieldOf, fieldShape } from "./region-fields";
const CURVES_KEPT = 3;
const curves = new WeakMap<RegionVolume, Map<string, Uint8Array>>();

/**
 * Four frames' inside-ness (each field's `R`) in one texture's four channels, or null when a frame has no regions or
 * the four grids differ in shape. A volume keeps the last few, so playing forward reads each once.
 */
export function packedCurve(volume: RegionVolume, four: number[]): Uint8Array | null {
  const key = four.join(",");
  const known = curves.get(volume)?.get(key);
  if (known) return known;
  const grids = four.map((frame) => volume.frames[frame]?.grid ?? null);
  if (grids.some((grid) => !grid)) return null;
  const shape = fieldShape(grids[0]!).join(",");
  if (grids.some((grid) => fieldShape(grid!).join(",") !== shape)) return null;
  const fieldsOf = grids.map((grid) => fieldOf(grid!));
  const size = fieldsOf[0].length >> 2;
  // Each point's inside-ness is smoothed through time over a frame and its neighbours, (before + 2 m + after) / 4 with
  // m the median of the three: a steady or steadily changing point keeps its value, while a point inside on one frame
  // only (a region's one-frame blip) or outside on one frame only (a one-frame hole) takes its neighbours' value. A
  // neighbour without regions, or on another grid, stands in for itself.
  const count = volume.frames.length;
  const way = Math.sign(four[2] - four[1]) || Math.sign(four[3] - four[0]) || 1;
  const fieldAt = (frame: number, fallback: Uint8Array): Uint8Array => {
    const grid = frame >= 0 && frame < count ? volume.frames[frame]?.grid : null;
    return grid && fieldShape(grid).join(",") === shape ? fieldOf(grid) : fallback;
  };
  const packed = new Uint8Array(4 * size);
  for (let channel = 0; channel < 4; channel += 1) {
    const field = fieldsOf[channel];
    const before = fieldAt(four[channel] - way, field);
    const after = fieldAt(four[channel] + way, field);
    for (let at = 0; at < size; at += 1) {
      const x = before[4 * at], y = field[4 * at], z = after[4 * at];
      const median = Math.max(Math.min(x, y), Math.min(Math.max(x, y), z));
      packed[4 * at + channel] = (x + 2 * median + z + 2) >> 2;
    }
  }
  // A region on only one frame of the step keeps its shape across all four channels, so it fades (the shader weights
  // its colour by the step) rather than shrinking into nothing.
  const [, from, to] = four;
  if (from === to) return keep(volume, key, packed);
  for (const [own, other] of [[from, to], [to, from]] as const) {
    const lone = loneRegions(volume.frames[own]!, volume.frames[other]!);
    if (!lone.size) continue;
    const labels = drawnLabels(volume.frames[own]!.grid).labels;
    const channel = own === from ? 1 : 2;
    const ownSide = own === from ? [0, 1] : [2, 3];
    for (let at = 0; at < size; at += 1) {
      if (!lone.has(labels[at]) && !lone.has(fieldsOf[channel][4 * at + 1])) continue;
      const value = packed[4 * at + channel];
      for (let at_ = 0; at_ < 4; at_ += 1) {
        const index = 4 * at + at_;
        packed[index] = ownSide.includes(at_) ? value : Math.max(packed[index], value);
      }
    }
  }
  return keep(volume, key, packed);
}

function keep(volume: RegionVolume, key: string, packed: Uint8Array): Uint8Array {
  let kept = curves.get(volume);
  if (!kept) curves.set(volume, (kept = new Map()));
  kept.set(key, packed);
  while (kept.size > CURVES_KEPT) kept.delete(kept.keys().next().value!);
  return packed;
}

/** The region numbers of `own` whose cavity is not drawn on `other`: they fade over a step between the two. */
function loneRegions(own: RegionFrame, other: RegionFrame): Set<number> {
  const lone = new Set<number>();
  if (!own.labels || !other.labels) return lone;
  const there = new Set(other.labels.filter((label, at) => label && other.colors[at]));
  own.labels.forEach((label, at) => {
    if (label && own.colors[at] && !there.has(label)) lone.add(at + 1);
  });
  return lone;
}

