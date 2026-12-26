/** How many rows have each radius, for the coverage pass: its list is these rows ordered by it (`rowsByRadius`). */
export interface RadiusOrder { radii: Float64Array; upTo: Uint32Array }

/** The rows of `order`, largest radius first and in their own order within one; `radiusOf` walks the rows' radii. */
export function rowsByRadius(order: RadiusOrder, radiusOf: (take: (radius: number, row: number) => void) => void): Float32Array {
  const { radii, upTo } = order, count = upTo[upTo.length - 1] ?? 0;
  const next = new Map<number, number>();
  radii.forEach((radius, at) => next.set(radius, count - upTo[at]));
  const list = new Float32Array(count);
  radiusOf((radius, row) => {
    const slot = next.get(radius)!;
    list[slot] = row;
    next.set(radius, slot + 1);
  });
  return list;
}

/** Count the rows by radius while the atom texels are already being written; keep original double radii. */
export function radiusOrder() {
  const counts = new Map<number, number>();
  return {
    add(radius: number) { counts.set(radius, (counts.get(radius) ?? 0) + 1); },
    finish(): RadiusOrder {
      const radii = Float64Array.from(counts.keys()).sort();
      let reached = 0;
      return { radii, upTo: Uint32Array.from(radii, (radius) => (reached += counts.get(radius)!)) };
    },
  };
}
