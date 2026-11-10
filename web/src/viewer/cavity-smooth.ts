import { smoother } from "../engine/smoother";

/** Labels keep the existing heavier penalty, derived from Motion damping. */
export { LABEL_PENALTY_FACTOR } from "../engine/marker-smoothing";

/** Frames each side a frame is compared with when looking for a spike. */
const SPIKE_REACH = 2;
/** A frame further than this many robust standard deviations from its neighbours' median is a spike. */
const SPIKE_LIMIT = 3;

/**
 * `values` with every one-frame spike replaced by its neighbours' median (a Hampel filter): within `SPIKE_REACH`
 * frames either side, a value further from the window's median than `SPIKE_LIMIT` times 1.4826 times the window's
 * median absolute deviation is a spike. An MD run whose cavity widened 1.7 A on one frame is the case this is for; a
 * lasting change has the window's median with it and passes.
 */
export function despike(values: ArrayLike<number>): Float64Array {
  const n = values.length;
  const cleaned = Float64Array.from(values);
  const window: number[] = [];
  for (let i = 0; i < n; i += 1) {
    window.length = 0;
    for (let j = Math.max(0, i - SPIKE_REACH); j <= Math.min(n - 1, i + SPIKE_REACH); j += 1) window.push(values[j]);
    if (window.length < 3) continue;
    window.sort((x, y) => x - y);
    const middle = window[window.length >> 1];
    const deviations = window.map((value) => Math.abs(value - middle)).sort((x, y) => x - y);
    const spread = 1.4826 * deviations[deviations.length >> 1];
    if (Math.abs(values[i] - middle) > SPIKE_LIMIT * Math.max(spread, 1e-6)) cleaned[i] = middle;
  }
  return cleaned;
}

/** Cavity-owned spike cleaning followed by the engine's Huber fit. */
export function smoothCavity(raw: ArrayLike<number>, damping: number, penaltyFactor = 1): Float64Array {
  return smoother(damping === 0 ? raw : despike(raw), { damping, penaltyFactor, robust: true });
}
