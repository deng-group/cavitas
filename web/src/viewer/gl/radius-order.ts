/** Build the coverage list while the atom texels are already being written; keep original double radii. */
export function radiusOrder(count: number) {
  const codes = new Uint32Array(count);
  const byRadius = new Map<number, { code: number; count: number }>();
  return {
    add(radius: number, row: number) {
      let known = byRadius.get(radius);
      if (!known) byRadius.set(radius, known = { code: byRadius.size, count: 0 });
      known.count++;
      codes[row] = known.code;
    },
    finish() {
      const radii = Float64Array.from(byRadius.keys()).sort();
      const upTo = new Uint32Array(radii.length), next = new Uint32Array(radii.length);
      let reached = 0;
      radii.forEach((radius, at) => {
        const known = byRadius.get(radius)!;
        reached += known.count;
        upTo[at] = reached;
        next[known.code] = count - reached;
      });
      const list = new Float32Array(count);
      for (let row = 0; row < count; row++) list[next[codes[row]]++] = row;
      return { radii, upTo, list };
    },
  };
}
