/**
 * The frame-cost governor's model of a frame's cost (`spec/rendering/md60.md`, 2026-11-29): the cost smoothed as
 * Jacobson's round-trip estimator smooths a round trip (a mean and a mean deviation), and the cost read as an affine
 * function of the drawn area, c = F + K a with a the share squared, fitted by recursive least squares with exponential
 * forgetting (Bjorck). The integral law that sets the area from them, and its gain's stability bound for a cost that
 * arrives d windows late, 0 < gamma < 2 sin(pi / (2 (2 d + 1))), are this project's own construction (the second rendering advice).
 */

/** The smoothed cost: its mean and mean deviation, in ms. */
export interface CostSmoother { mean: number; deviation: number; primed: boolean }

/** The affine fit c = F + K a: its parameters and their 2 x 2 covariance, row-major. */
export interface AffineFit { fixed: number; perArea: number; covariance: [number, number, number, number]; primed: boolean }

/** How fast the fit forgets: each window's weight falls by this factor a window. */
const FORGETTING = 0.95;

/** The covariance a fit starts from, and the trace it is held under so that it cannot wind up without excitation. */
const PRIOR = 25;
const MOST_TRACE = 1e4;

/** A smoother with nothing measured. */
export const freshSmoother = (): CostSmoother => ({ mean: 0, deviation: 0, primed: false });

/** A fit with nothing measured. */
export const freshFit = (): AffineFit => ({ fixed: 0, perArea: 0, covariance: [PRIOR, 0, 0, PRIOR], primed: false });

/**
 * Smooth `cost` into `smoother` in place, as Jacobson's estimator smooths a round trip: the mean moves an eighth of
 * its error and the deviation a quarter of its change. The deviation is taken from the fit's error, `cost - predicted`,
 * not from the mean's, so the change of cost a change of area makes is not counted as noise. The first cost sets the
 * mean and an eighth of it the deviation.
 * @param smoother the state, changed in place
 * @param cost a window's typical frame cost, ms
 * @param predicted the fit's cost at the window's area before the window was folded in, ms
 */
export function smoothCost(smoother: CostSmoother, cost: number, predicted: number): void {
  if (!smoother.primed) {
    smoother.mean = cost;
    smoother.deviation = cost / 8;
    smoother.primed = true;
    return;
  }
  smoother.mean += (cost - smoother.mean) / 8;
  smoother.deviation += (Math.abs(cost - predicted) - smoother.deviation) / 4;
}

/** The fit's cost at `area`, ms; `fallback` before the fit has seen a window. */
export const predictedCost = (fit: AffineFit, area: number, fallback: number): number => (fit.primed ? fit.fixed + fit.perArea * area : fallback);

/**
 * Fold one window, cost `cost` at drawn area `area`, into `fit` in place by recursive least squares with forgetting.
 * The first window starts the fit as proportional (F 0, K cost over area); the covariance is scaled down whenever its
 * trace passes `MOST_TRACE`.
 * @param fit the state, changed in place
 * @param area the share squared the window was drawn at
 * @param cost its typical frame cost, ms
 */
export function fitCost(fit: AffineFit, area: number, cost: number): void {
  if (!fit.primed) {
    fit.fixed = 0;
    fit.perArea = cost / Math.max(area, 1e-3);
    fit.primed = true;
    return;
  }
  const [p00, p01, p10, p11] = fit.covariance;
  const px0 = p00 + p01 * area, px1 = p10 + p11 * area;
  const gain = 1 / (FORGETTING + px0 + area * px1);
  const k0 = px0 * gain, k1 = px1 * gain;
  const error = cost - (fit.fixed + fit.perArea * area);
  fit.fixed += k0 * error;
  fit.perArea += k1 * error;
  const xp0 = p00 + area * p10, xp1 = p01 + area * p11;
  const next: [number, number, number, number] = [(p00 - k0 * xp0) / FORGETTING, (p01 - k0 * xp1) / FORGETTING,
    (p10 - k1 * xp0) / FORGETTING, (p11 - k1 * xp1) / FORGETTING];
  const trace = next[0] + next[3];
  fit.covariance = trace > MOST_TRACE ? next.map((value) => (value * MOST_TRACE) / trace) as [number, number, number, number] : next;
}

/**
 * The cost per unit of area the integral law divides by: the fit's slope, held between a fifth and five times the
 * proportional reading `cost / area`, so a fit not yet excited by a second area cannot stall or throw the law.
 * @param fit the affine fit
 * @param mean the window's cost, ms
 * @param area the area the cost was measured at
 */
export function slopeOf(fit: AffineFit, mean: number, area: number): number {
  const proportional = mean / Math.max(area, 1e-3);
  return Math.min(5 * proportional, Math.max(0.2 * proportional, fit.perArea));
}

/**
 * The largest integral gain for which a ← a + gamma (B - c) / K is stable when the cost arrives `delay` windows late
 * (the roots of z^(d+1) - z^d + gamma inside the unit circle): 2 sin(pi / (2 (2 d + 1))).
 * @param delay windows between a change of area and the first cost that shows it
 */
export const stableGain = (delay: number): number => 2 * Math.sin(Math.PI / (2 * (2 * delay + 1)));
