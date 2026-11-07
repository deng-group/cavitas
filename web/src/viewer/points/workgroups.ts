/** Match a 64-lane workgroup to measured nonempty-tile occupancy, without changing point membership. */
export function tileBatchFor(mean: number, pointsOnly: boolean, requested: unknown = "auto"): number {
  if (!pointsOnly || !Number.isFinite(mean) || mean <= 0) return 1;
  const batch = requested === "auto" ? 2 ** Math.max(0, Math.min(6, Math.floor(Math.log2(64 / mean)))) : Number(requested);
  return Number.isInteger(batch) && batch >= 1 && batch <= 64 && (batch & (batch - 1)) === 0 ? batch : 1;
}
