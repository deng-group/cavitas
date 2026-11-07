/**
 * A cavity's path through the frames of a sequence, smoothed (`spec/rendering/cavities.md`, "A followed cavity moves
 * smoothly").
 *
 * Each frame's search places a cavity's sphere at its widest point and sizes it by that point's clearance. Between
 * frames that point jitters with the search's grid and can hop from one end of an elongated cavity to the other, so a
 * curve drawn exactly through every frame's sphere wobbles and jumps. Here each coordinate of a cavity's run of frames
 * is fitted by a Whittaker smoother: the curve z that minimises
 *
 *   sum_i w_i (y_i - z_i)^2 + lambda * sum_i (z_{i-1} - 2 z_i + z_{i+1})^2,
 *
 * a discrete smoothing spline, solved exactly in O(n) through its five-band normal matrix. A few rounds of Huber
 * weights make a single frame that hops away count less than a run of frames that moves, so a lone spike is ignored
 * and a lasting move becomes a glide. The whole track is fitted once when it arrives; playing reads the result.
 */

/** How strongly a sphere's path is smoothed: its features shorter than about 2 pi lambda^(1/4) frames (6 here) go. */
export const SPHERE_SMOOTHING = 1;
/** How strongly a badge's path is smoothed: heavier, so the name drifts calmly over a sphere that turns quickly. */
export const BADGE_SMOOTHING = 40;
/** Rounds of reweighting against frames that hop away from the rest. */
const ROBUST_ROUNDS = 3;
/** Huber's constant: a residual within this many robust standard deviations counts in full. */
const HUBER = 1.345;

/**
 * The Whittaker fit of `values` with weights `weights` and second-difference penalty `lambda`, into a new array.
 *
 * The normal matrix W + lambda D'D is symmetric, positive definite and five-banded; it is factored as L D L' with
 * L unit lower-triangular of bandwidth two and solved forward and back.
 */
export function whittaker(values: ArrayLike<number>, weights: ArrayLike<number>, lambda: number): Float64Array {
  const n = values.length;
  const fitted = new Float64Array(n);
  if (n < 3 || lambda <= 0) {
    for (let i = 0; i < n; i += 1) fitted[i] = values[i];
    return fitted;
  }
  const main = new Float64Array(n);
  const first = new Float64Array(n);
  const second = new Float64Array(n);
  for (let i = 0; i < n; i += 1) main[i] = weights[i];
  // lambda D'D, D the (n-2) x n second-difference matrix, row k = (1, -2, 1) at k, k+1, k+2.
  for (let k = 0; k < n - 2; k += 1) {
    main[k] += lambda;
    main[k + 1] += 4 * lambda;
    main[k + 2] += lambda;
    first[k] -= 2 * lambda;
    first[k + 1] -= 2 * lambda;
    second[k] += lambda;
  }
  const pivot = new Float64Array(n);
  const below1 = new Float64Array(n);
  const below2 = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const l2 = i >= 2 ? second[i - 2] / pivot[i - 2] : 0;
    const l1 = i >= 1 ? (first[i - 1] - (i >= 2 ? l2 * pivot[i - 2] * below1[i - 1] : 0)) / pivot[i - 1] : 0;
    below2[i] = l2;
    below1[i] = l1;
    pivot[i] = main[i] - (i >= 1 ? l1 * l1 * pivot[i - 1] : 0) - (i >= 2 ? l2 * l2 * pivot[i - 2] : 0);
  }
  for (let i = 0; i < n; i += 1) {
    fitted[i] = weights[i] * values[i] - (i >= 1 ? below1[i] * fitted[i - 1] : 0) - (i >= 2 ? below2[i] * fitted[i - 2] : 0);
  }
  for (let i = 0; i < n; i += 1) fitted[i] /= pivot[i];
  for (let i = n - 1; i >= 0; i -= 1) {
    fitted[i] -= (i + 1 < n ? below1[i + 1] * fitted[i + 1] : 0) + (i + 2 < n ? below2[i + 2] * fitted[i + 2] : 0);
  }
  return fitted;
}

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

/**
 * The Whittaker fit of `values`, after one-frame spikes are replaced (`despike`), with frames that still stand away
 * from the rest weighted down by Huber's rule.
 */
export function robustSmooth(raw: ArrayLike<number>, lambda: number): Float64Array {
  const values = despike(raw);
  const n = values.length;
  const weights = new Float64Array(n).fill(1);
  let fitted = whittaker(values, weights, lambda);
  if (n < 5) return fitted;
  const residuals = new Float64Array(n);
  for (let round = 0; round < ROBUST_ROUNDS; round += 1) {
    for (let i = 0; i < n; i += 1) residuals[i] = Math.abs(values[i] - fitted[i]);
    const scale = 1.4826 * median(residuals);
    if (!(scale > 1e-9)) break;
    const limit = HUBER * scale;
    for (let i = 0; i < n; i += 1) weights[i] = residuals[i] <= limit ? 1 : limit / residuals[i];
    fitted = whittaker(values, weights, lambda);
  }
  return fitted;
}

function median(values: Float64Array): number {
  const sorted = Float64Array.from(values).sort();
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : 0.5 * (sorted[middle - 1] + sorted[middle]);
}
