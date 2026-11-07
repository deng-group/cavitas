/** Static perspective point-only proof. This bounds the actual float32 radius test, not a sampled estimate. */
export function perspectivePoints(projection: ArrayLike<number>, size: readonly [number, number],
  modelView: ArrayLike<number>, bounds: { readonly lower: readonly number[]; readonly upper: readonly number[] },
  elements: readonly { readonly radius: number }[], pointPx: number): boolean {
  if (Math.fround(projection[15]) !== 0 || !elements.length) return false;
  const normal = 2 ** -126, limit = 2 ** 120, eps = 2 ** -23, slack = 8 * eps;
  const ordinary = (x: number) => Number.isFinite(x) && Math.abs(x) <= limit && (x === 0 || Math.abs(x) >= normal);
  if (!Array.from({ length: 16 }, (_, i) => Math.fround(projection[i])).every(ordinary) ||
    !Array.from({ length: 16 }, (_, i) => Math.fround(modelView[i])).every(ordinary)) return false;
  const threshold = Math.fround(pointPx);
  const numerators = size.map(x => Math.fround(2 / x));
  const denominators = [Math.fround(projection[0]), Math.fround(projection[5])];
  if (![threshold, ...numerators, ...denominators].every(x => ordinary(x) && x > 0)) return false;
  const pixel = Math.max(numerators[0] / denominators[0], numerators[1] / denominators[1]);
  if (!(pixel >= 2 * normal && pixel <= limit / 2)) return false;
  let upperZ = Math.fround(modelView[14]), absolute = Math.abs(upperZ), coefficients = 0;
  if (!ordinary(upperZ)) return false;
  for (let axis = 0; axis < 3; axis++) {
    const m = Math.fround(modelView[2 + axis * 4]);
    const low = Math.fround(bounds.lower[axis]), high = Math.fround(bounds.upper[axis]);
    if (!ordinary(m) || !Number.isFinite(low) || !Number.isFinite(high) || low > high || Math.max(Math.abs(low), Math.abs(high)) > limit) return false;
    upperZ += Math.max(m * low, m * high);
    absolute += Math.abs(m) * Math.max(Math.abs(low), Math.abs(high));
    coefficients += Math.abs(m);
  }
  if (!(absolute <= limit)) return false;
  // Four-term dot product, any permitted fusion/order: 32 epsilon exceeds its normal arithmetic bound.
  // The absolute term also covers input/intermediate flush-to-zero, including coordinates near zero.
  const error = 32 * eps * absolute + 32 * normal * (1 + coefficients);
  const nearest = -upperZ - error;
  if (!(nearest >= 2 * normal && nearest <= limit)) return false;
  // onePixel has one division; pixelAt adds a multiplication; the radius test has a second division.
  // Each normal division has an eight-ULP relative margin (WGSL permits 2.5 ULP).
  const pixelLower = pixel * (1 - slack) * nearest * (1 - slack);
  if (!(pixelLower >= 2 * normal && pixelLower <= limit)) return false;
  let largest = 0;
  for (const element of elements) {
    const radius = Math.fround(element.radius);
    if (!ordinary(radius) || radius <= 0) return false;
    largest = Math.max(largest, radius);
  }
  const upper = largest / pixelLower * (1 + slack);
  return Number.isFinite(upper) && upper >= 2 * normal && upper <= threshold;
}
