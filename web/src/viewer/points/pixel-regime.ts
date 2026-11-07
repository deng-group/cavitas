export type PixelRegime = "mixed" | "points" | "quads";

/** Prove an orthographic frame's size regime without reading its positions. */
export function pixelRegime(projection: ArrayLike<number>, size: readonly [number, number],
  elements: readonly { readonly radius: number }[], pointPx: number): PixelRegime {
  if (Math.fround(projection[15]) !== 1 || elements.length === 0) return "mixed";
  const normal = 2 ** -126, upper = 2 ** 126;
  const threshold = Math.fround(pointPx);
  if (!Number.isFinite(threshold) || threshold < normal || threshold > upper) return "mixed";
  // WGSL normal-range division permits 2.5 ULP. Both divisions get an eight-ULP margin;
  // uniform conversion is reproduced exactly, and non-normal/overflow cases use the general path.
  // https://www.w3.org/TR/2026/CRD-WGSL-20261021/#floating-point-accuracy
  const slack = 8 * 2 ** -23;
  const numerators = size.map(value => Math.fround(2 / value));
  const denominators = [Math.fround(projection[0]), Math.fround(projection[5])];
  if ([...numerators, ...denominators].some(value => !Number.isFinite(value) || value < normal || value > upper)) return "mixed";
  const pixel = Math.max(numerators[0] / denominators[0], numerators[1] / denominators[1]);
  if (!Number.isFinite(pixel) || pixel < normal * 2 || pixel > upper / 2) return "mixed";
  let smallest = Infinity, largest = 0;
  for (const element of elements) {
    const radius = Math.fround(element.radius);
    if (!Number.isFinite(radius) || radius < normal || radius > upper) return "mixed";
    smallest = Math.min(smallest, radius); largest = Math.max(largest, radius);
  }
  const pixelUpper = pixel * (1 + slack), pixelLower = pixel * (1 - slack);
  if (smallest / pixelUpper < normal * 2 || largest / pixelLower >= upper) return "mixed";
  if (smallest / pixelUpper * (1 - slack) > threshold) return "quads";
  if (largest / pixelLower * (1 + slack) <= threshold) return "points";
  return "mixed";
}
