/**
 * The Whittaker fit of `values` with weights `weights` and second-difference penalty `lambda`, into a new array.
 *
 * The normal matrix W + lambda D'D is symmetric, positive definite and five-banded; it is factored as L D L' with
 * L unit lower-triangular of bandwidth two and solved forward and back.
 */
function whittaker(values: ArrayLike<number>, weights: ArrayLike<number>, lambda: number): Float64Array {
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
  // D annihilates affine paths. Remove one before solving so constants and
  // steady drift survive even when the penalty is much larger than the weights.
  const slope = (values[n - 1] - values[0]) / (n - 1);
  const centred = Float64Array.from({ length: n }, (_, i) => values[i] - (values[0] + slope * i));
  const solve = (rhs: Float64Array): Float64Array => {
    const result = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      result[i] = rhs[i] - (i >= 1 ? below1[i] * result[i - 1] : 0) - (i >= 2 ? below2[i] * result[i - 2] : 0);
    }
    for (let i = 0; i < n; i += 1) result[i] /= pivot[i];
    for (let i = n - 1; i >= 0; i -= 1) {
      result[i] -= (i + 1 < n ? below1[i + 1] * result[i + 1] : 0) + (i + 2 < n ? below2[i + 2] * result[i + 2] : 0);
    }
    return result;
  };
  fitted.set(solve(Float64Array.from(centred, (value, i) => weights[i] * value)));
  // Refine using W(y-z) - lambda D'Dz, avoiding subtraction of large matrix
  // products. Reuse the factors: two corrections still cost linear time.
  for (let round = 0; round < 2; round += 1) {
    const residual = Float64Array.from(centred, (value, i) => weights[i] * (value - fitted[i]));
    for (let k = 0; k < n - 2; k += 1) {
      const curvature = lambda * ((fitted[k] - fitted[k + 1]) + (fitted[k + 2] - fitted[k + 1]));
      residual[k] -= curvature;
      residual[k + 1] += 2 * curvature;
      residual[k + 2] -= curvature;
    }
    const correction = solve(residual);
    for (let i = 0; i < n; i += 1) fitted[i] += correction[i];
  }
  for (let i = 0; i < n; i += 1) fitted[i] += values[0] + slope * i;
  return fitted;
}

/** Whole-series Whittaker fits. Prepare on data/settings changes; playback only reads fitted samples. */
export interface SmootherOptions {
  /** Damping in frames; zero returns the input unchanged in a new array. */
  damping: number;
  /** Up to three Huber residual reweightings; false by default. */
  robust?: boolean;
  /** Positive observation weights; one per sample, or all ones when omitted. */
  weights?: ArrayLike<number>;
  /** Multiplier of lambda, not of damping; one by default. */
  penaltyFactor?: number;
}

/** Fit finite samples without preprocessing or changing their coordinate system. */
export function smoother(values: ArrayLike<number>, options: SmootherOptions): Float64Array {
  const { damping, robust = false, penaltyFactor = 1 } = options;
  if (!Number.isFinite(damping) || damping < 0 || !Number.isFinite(penaltyFactor) || penaltyFactor <= 0) {
    throw new RangeError("Smoothing needs finite nonnegative damping and a positive finite penalty factor");
  }
  const base = options.weights ?? new Float64Array(values.length).fill(1);
  if (base.length !== values.length) throw new RangeError("Smoothing needs one weight per sample");
  for (let i = 0; i < values.length; i += 1) {
    if (!Number.isFinite(values[i]) || !Number.isFinite(base[i]) || base[i] <= 0) {
      throw new RangeError("Smoothing needs finite samples and positive finite weights");
    }
  }
  const lambda = (damping / (2 * Math.PI)) ** 4 * penaltyFactor;
  if (!Number.isFinite(lambda)) throw new RangeError("Smoothing penalty is too large");
  let fitted = whittaker(values, base, lambda);
  if (!robust || values.length < 5 || damping === 0) return fitted;
  const weights = new Float64Array(values.length);
  const residuals = new Float64Array(values.length);
  for (let round = 0; round < 3; round += 1) {
    for (let i = 0; i < values.length; i += 1) residuals[i] = Math.abs(values[i] - fitted[i]);
    const sorted = Float64Array.from(residuals).sort();
    const middle = sorted.length >> 1;
    const median = sorted.length % 2 ? sorted[middle] : 0.5 * (sorted[middle - 1] + sorted[middle]);
    const scale = 1.4826 * median;
    if (!(scale > 1e-9)) break;
    const limit = 1.345 * scale;
    for (let i = 0; i < weights.length; i += 1) {
      weights[i] = base[i] * (residuals[i] <= limit ? 1 : limit / residuals[i]);
    }
    fitted = whittaker(values, weights, lambda);
  }
  return fitted;
}
