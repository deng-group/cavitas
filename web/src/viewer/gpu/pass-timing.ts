/** Stable top-level intervals plus optional diagnostic points subintervals. */
export const PASSES = ["points", "shapes", "splat", "resolve", "seeds", "pyramid", "cull", "drawn",
  "points-classify", "points-splat", "points-sticks", "region-bake", "region-surface", "region-fill", "region-edge", "region-edge-compute", "density-depth", "density-underlay", "density-surface", "density-overlay", "region-march", "layer-seeds", "layer-pyramid", "layer-cull", "layer", "far-volume", "positions", "ao", "effects", "seed-shapes", "fresh-shapes", "translucent", "present", "hulls"] as const;
export type PassName = (typeof PASSES)[number];
export type PointStamps = Record<"classify" | "splat" | "sticks", GPUComputePassTimestampWrites>;

/** Detailed queries may overlap the overall points interval; never add them to the total. */
export function passMilliseconds(stamp: BigUint64Array, ran: readonly string[]): Record<string, number> {
  const index = (name: string) => PASSES.indexOf(name as PassName) * 2;
  const elapsed = (a: bigint, b: bigint) => Number(b - a) / 1e6;
  const result = Object.fromEntries(ran.map(name => {
    const at = index(name);
    return [name, elapsed(stamp[at], stamp[at + 1])];
  }));
  const points = index("points"), classify = index("points-classify"), splat = index("points-splat"), sticks = index("points-sticks");
  if (ran.includes("points") && stamp[classify] > 0n && stamp[sticks] > 0n) {
    result["points-clear"] = elapsed(stamp[points], stamp[classify]);
    result["points-classify"] = elapsed(stamp[classify], stamp[classify + 1]);
    result["points-splat"] = elapsed(stamp[splat], stamp[splat + 1]);
    // The last pass ends the overall interval, avoiding another timing-only pass.
    result["points-sticks"] = elapsed(stamp[sticks], stamp[points + 1]);
    result["points-boundaries"] = result.points - result["points-clear"] - result["points-classify"]
      - result["points-splat"] - result["points-sticks"];
  }
  return result;
}
