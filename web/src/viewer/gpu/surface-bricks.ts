/**
 * Conservative extrema, including the trilinear footprint at a brick boundary. Texture axes are x,y,z.
 *
 * Brick `b` along an axis of `n` samples covers samples `8b - 1` to `min(n, 8b + 8)`, wrapped across the cell. A minimum or maximum over a
 * box is the same taken along x, then y, then z, so each axis is reduced on its own: about 1.4 reads a sample and channel, where reading
 * every brick's whole box read about 2 with the wrap worked out at each.
 */
export const SURFACE_BRICK = 8;
export interface Bricks { size: [number, number, number]; low: Uint8Array<ArrayBuffer>; high: Uint8Array<ArrayBuffer> }
const promised = new WeakMap<Uint8Array, () => Bricks>();
const ofChannel = new WeakMap<Uint8Array, Bricks>();

/** Each brick's extrema over the RGBA bytes `data`: the red channel alone, or all four for a curve. */
export function surfaceBricks(data: Uint8Array, shape: readonly [number, number, number], curve: boolean): Bricks {
  const known = promised.get(data);
  if (known) return known();
  return extrema(data, shape, curve ? 4 : 1, 4);
}

/**
 * Say how `data`'s bricks can be had without reading it: a texture packed from other samples whose extrema are already known (each
 * channel of a played step is one frame's smoothed field, `region-curves.ts`). Asked for only when the texture is reserved.
 */
export function promiseBricks(data: Uint8Array, bricks: () => Bricks): void {
  promised.set(data, bricks);
}

/** The extrema of one byte a sample, made once for each array. */
export function channelBricks(data: Uint8Array, shape: readonly [number, number, number]): Bricks {
  let known = ofChannel.get(data);
  if (!known) ofChannel.set(data, known = extrema(data, shape, 1, 1));
  return known;
}

function extrema(data: Uint8Array, shape: readonly [number, number, number], channels: number, stride: number): Bricks {
  const [nx, ny, nz] = shape;
  const size = shape.map(n => Math.ceil(n / SURFACE_BRICK)) as [number, number, number];
  const [sx, sy, sz] = size;
  const windows = shape.map(windowsOf);
  const alongX = { low: new Uint8Array(nz * ny * sx * channels), high: new Uint8Array(nz * ny * sx * channels) };
  const [startX, samplesX] = windows[0];
  for (let row = 0; row < nz * ny; row++) {
    const source = row * nx * stride, target = row * sx * channels;
    for (let brick = 0; brick < sx; brick++) {
      for (let c = 0; c < channels; c++) {
        let low = 255, high = 0;
        for (let at = startX[brick]; at < startX[brick + 1]; at++) {
          const value = data[source + stride * samplesX[at] + c];
          if (value < low) low = value;
          if (value > high) high = value;
        }
        alongX.low[target + brick * channels + c] = low; alongX.high[target + brick * channels + c] = high;
      }
    }
  }
  const alongY = reduce(alongX, nz, ny, sx * channels, windows[1], sy);
  const { low, high } = reduce(alongY, 1, nz, sy * sx * channels, windows[2], sz);
  return { size, low, high };
}

/** Per brick along an axis of `n` samples, the samples its window covers, wrapped: brick `b`'s are `samples[start[b]]` to `samples[start[b + 1] - 1]`. */
function windowsOf(n: number): [Int32Array, Int32Array] {
  const bricks = Math.ceil(n / SURFACE_BRICK);
  const start = new Int32Array(bricks + 1), samples: number[] = [];
  for (let brick = 0; brick < bricks; brick++) {
    start[brick] = samples.length;
    for (let at = brick * SURFACE_BRICK - 1; at <= Math.min(n, (brick + 1) * SURFACE_BRICK); at++) samples.push(((at % n) + n) % n);
  }
  start[bricks] = samples.length;
  return [start, Int32Array.from(samples)];
}

/** Reduce the middle axis (`n` samples into `bricks`) of extrema laid out as `outer` by `n` by `inner` values. */
function reduce(input: { low: Uint8Array; high: Uint8Array }, outer: number, n: number, inner: number,
  [start, samples]: [Int32Array, Int32Array], bricks: number) {
  const low = new Uint8Array(outer * bricks * inner).fill(255), high = new Uint8Array(outer * bricks * inner);
  for (let o = 0; o < outer; o++) {
    for (let brick = 0; brick < bricks; brick++) {
      const target = (o * bricks + brick) * inner;
      for (let at = start[brick]; at < start[brick + 1]; at++) {
        const source = (o * n + samples[at]) * inner;
        for (let i = 0; i < inner; i++) {
          const below = input.low[source + i], above = input.high[source + i];
          if (below < low[target + i]) low[target + i] = below;
          if (above > high[target + i]) high[target + i] = above;
        }
      }
    }
  }
  return { low, high };
}
