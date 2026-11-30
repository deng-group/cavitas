import type { RegionFrame, RegionVolume } from "./region-types";
import { drawnLabels, fieldOf, fieldShape } from "./region-fields";
import { channelBricks, promiseBricks } from "../gpu/surface-bricks";
const CURVES_KEPT = 3;
const curves = new WeakMap<RegionVolume, Map<string, Uint8Array>>();

/** Each frame's inside-ness smoothed through time, kept for the frames around the playhead: a step forward brings in one new frame, the other three are the last step's. */
const SMOOTHED_KEPT = 8;
const smoothedFrames = new WeakMap<RegionVolume, Map<number, Uint8Array>>();

/**
 * A frame's inside-ness (its field's `R`) smoothed through time over the frame and its neighbours, (before + 2 m + after) / 4 with m the median of the three: a steady or steadily changing point keeps its value, while a point inside on one frame only (a region's one-frame blip) or outside on one frame only (a one-frame hole) takes its neighbours' value. A neighbour without regions, or on another grid, stands in for itself. One byte a point.
 *
 * A point where none of the three frames draws a region is zero, so the march reads the packed step filtered, two reads a sample, with no test of its own: before, every sample looked up the step's two frames' region numbers at four grid points and tested each against what is drawn, twelve reads. The test belongs to the frame, not to the step, so a frame at rest and the steps either side of it hold the same bytes for it.
 */
function smoothed(volume: RegionVolume, frame: number, shape: string): Uint8Array {
  let kept = smoothedFrames.get(volume);
  if (!kept) smoothedFrames.set(volume, (kept = new Map()));
  const known = kept.get(frame);
  if (known) {
    kept.delete(frame);
    kept.set(frame, known);
    return known;
  }
  const field = fieldOf(volume.frames[frame]!.grid);
  const beside = (other: number): Uint8Array => {
    const grid = other >= 0 && other < volume.frames.length ? volume.frames[other]?.grid : null;
    return grid && fieldShape(grid).join(",") === shape ? fieldOf(grid) : field;
  };
  const besideDrawn = (other: number): Uint8Array => {
    const neighbour = other >= 0 && other < volume.frames.length ? volume.frames[other] : null;
    return drawnNumbers(neighbour && fieldShape(neighbour.grid).join(",") === shape ? neighbour : volume.frames[frame]!);
  };
  const before = beside(frame - 1), after = beside(frame + 1);
  const beforeDrawn = besideDrawn(frame - 1), drawn = drawnNumbers(volume.frames[frame]!), afterDrawn = besideDrawn(frame + 1);
  const size = field.length >> 2;
  const made = new Uint8Array(size);
  for (let at = 0; at < size; at += 1) {
    if (!beforeDrawn[before[4 * at + 1]] && !drawn[field[4 * at + 1]] && !afterDrawn[after[4 * at + 1]]) continue;
    const x = before[4 * at], y = field[4 * at], z = after[4 * at];
    const median = Math.max(Math.min(x, y), Math.min(Math.max(x, y), z));
    made[at] = (x + 2 * median + z + 2) >> 2;
  }
  kept.set(frame, made);
  while (kept.size > SMOOTHED_KEPT) kept.delete(kept.keys().next().value!);
  return made;
}

/** Per region number, whether a frame draws it: it has a colour and an opacity that rounds above nothing, as the palette holds it (`RegionDraw.hold`). */
export function drawnNumbers(frame: RegionFrame): Uint8Array {
  const drawn = new Uint8Array(256);
  frame.colors.forEach((color, at) => {
    if (!color || at + 1 > 255) return;
    const opacity = Math.max(0, Math.min(1, frame.opacities?.[at] ?? 1));
    if (Math.max(1, Math.round(255 * opacity)) >= 2) drawn[at + 1] = 1;
  });
  return drawn;
}

/**
 * Four frames' smoothed inside-ness (`smoothed`) in one texture's four channels, or null when a frame has no regions or the four grids differ in shape. A volume keeps the last few, so playing forward reads each once.
 */
export function packedCurve(volume: RegionVolume, four: number[]): Uint8Array | null {
  const key = four.join(",");
  const known = curves.get(volume)?.get(key);
  if (known) return known;
  const grids = four.map((frame) => volume.frames[frame]?.grid ?? null);
  if (grids.some((grid) => !grid)) return null;
  const shape = fieldShape(grids[0]!).join(",");
  if (grids.some((grid) => fieldShape(grid!).join(",") !== shape)) return null;
  const size = fieldOf(grids[0]!).length >> 2;
  const packed = new Uint8Array(4 * size);
  const channels = four.map((frame) => smoothed(volume, frame, shape));
  channels.forEach((frame, channel) => {
    for (let at = 0; at < size; at += 1) packed[4 * at + channel] = frame[at];
  });
  let altered = false;
  // A region on only one frame of the step keeps its shape across all four channels, so it fades (the shader weights
  // its colour by the step) rather than shrinking into nothing.
  const [, from, to] = four;
  if (from !== to) {
    const fromField = fieldOf(grids[1]!), toField = fieldOf(grids[2]!);
    for (const [own, other] of [[from, to], [to, from]] as const) {
      const lone = loneRegions(volume.frames[own]!, volume.frames[other]!);
      if (!lone.size) continue;
      altered = true;
      const labels = drawnLabels(volume.frames[own]!.grid).labels;
      const ownField = own === from ? fromField : toField;
      const channel = own === from ? 1 : 2;
      const ownSide = own === from ? [0, 1] : [2, 3];
      for (let at = 0; at < size; at += 1) {
        if (!lone.has(labels[at]) && !lone.has(ownField[4 * at + 1])) continue;
        const value = packed[4 * at + channel];
        for (let at_ = 0; at_ < 4; at_ += 1) {
          const index = 4 * at + at_;
          packed[index] = ownSide.includes(at_) ? value : Math.max(packed[index], value);
        }
      }
    }
  }
  // Each channel is one frame's smoothed inside-ness unchanged, so a brick's extrema in it are that frame's own, made once a frame.
  if (!altered) {
    const [n0, n1, n2] = fieldShape(grids[0]!);
    promiseBricks(packed, () => {
      const each = channels.map((frame) => channelBricks(frame, [n2, n1, n0]));
      const low = new Uint8Array(4 * each[0].low.length), high = new Uint8Array(low.length);
      each.forEach((bricks, channel) => {
        for (let brick = 0; brick < bricks.low.length; brick += 1) {
          low[4 * brick + channel] = bricks.low[brick];
          high[4 * brick + channel] = bricks.high[brick];
        }
      });
      return { size: each[0].size, low, high };
    });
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

