/**
 * A cubic Hermite curve through a series of points, with gaps.
 *
 * The tangents at the knots are Fritsch–Carlson's unless they are given: the
 * curve then rises only where the data rises and falls only where it falls, so
 * a smooth line between the frames of a band never shows a barrier or a dip
 * that no frame measured. Given tangents -- a band's forces along its path, as
 * dE/dx -- are taken as they are, which is the curve a nudged elastic band's
 * own analysis draws. A `null` value is a frame with nothing measured, and the
 * curve stops there and starts again after it.
 *
 * Every piece is a cubic in x, and a cubic Hermite piece is exactly a Bézier
 * with its control points a third of the way along each tangent, so the path
 * is written in the curve's own pieces rather than sampled.
 */
export interface Curve {
  /** The curve's value at `x`, or null where no run of it stands; straight between the knots if `smooth` is false. */
  at(x: number, smooth?: boolean): number | null;
  /** An SVG path of the curve through `sx` and `sy`, straight between the knots if `smooth` is false. */
  path(sx: (x: number) => number, sy: (y: number) => number, smooth?: boolean): string;
}

interface Run {
  xs: number[];
  ys: number[];
  ms: number[];
}

export function fit(xs: readonly number[], ys: readonly (number | null)[], slopes?: readonly (number | null)[]): Curve {
  const runs: Run[] = [];
  let run: Run | null = null;
  ys.forEach((y, index) => {
    if (y === null || !Number.isFinite(y)) {
      run = null;
      return;
    }
    if (!run) runs.push((run = { xs: [], ys: [], ms: [] }));
    run.xs.push(xs[index]);
    run.ys.push(y);
    run.ms.push(slopes?.[index] ?? Number.NaN);
  });
  for (const each of runs) tangents(each);

  return {
    at(x, smooth = true) {
      for (const { xs: rx, ys: ry, ms } of runs) {
        const last = rx.length - 1;
        if (x < rx[0] || x > rx[last]) continue;
        if (last === 0) return ry[0];
        let k = 0;
        while (k < last - 1 && x > rx[k + 1]) k += 1;
        if (!smooth) return ry[k] + ((ry[k + 1] - ry[k]) * (x - rx[k])) / (rx[k + 1] - rx[k]);
        return hermite(rx[k], rx[k + 1], ry[k], ry[k + 1], ms[k], ms[k + 1], x);
      }
      return null;
    },
    path(sx, sy, smooth = true) {
      return runs
        .map(({ xs: rx, ys: ry, ms }) => {
          let d = `M${sx(rx[0])},${sy(ry[0])}`;
          for (let k = 0; k < rx.length - 1; k += 1) {
            if (!smooth) {
              d += `L${sx(rx[k + 1])},${sy(ry[k + 1])}`;
              continue;
            }
            const third = (rx[k + 1] - rx[k]) / 3;
            d += `C${sx(rx[k] + third)},${sy(ry[k] + ms[k] * third)},` +
              `${sx(rx[k + 1] - third)},${sy(ry[k + 1] - ms[k + 1] * third)},` +
              `${sx(rx[k + 1])},${sy(ry[k + 1])}`;
          }
          return d;
        })
        .join("");
    },
  };
}

/** Fill every tangent not given with Fritsch–Carlson's monotone one. */
function tangents({ xs, ys, ms }: Run): void {
  const n = xs.length;
  if (n < 2) {
    ms.fill(0);
    return;
  }
  const secants = Array.from({ length: n - 1 }, (_, k) => (ys[k + 1] - ys[k]) / (xs[k + 1] - xs[k]));
  const monotone = new Array<number>(n);
  monotone[0] = secants[0];
  monotone[n - 1] = secants[n - 2];
  for (let k = 1; k < n - 1; k += 1) {
    monotone[k] = secants[k - 1] * secants[k] <= 0 ? 0 : (secants[k - 1] + secants[k]) / 2;
  }
  for (let k = 0; k < n - 1; k += 1) {
    if (secants[k] === 0) {
      monotone[k] = 0;
      monotone[k + 1] = 0;
      continue;
    }
    const a = monotone[k] / secants[k];
    const b = monotone[k + 1] / secants[k];
    const size = a * a + b * b;
    if (size > 9) {
      const t = 3 / Math.sqrt(size);
      monotone[k] = t * a * secants[k];
      monotone[k + 1] = t * b * secants[k];
    }
  }
  for (let k = 0; k < n; k += 1) if (!Number.isFinite(ms[k])) ms[k] = monotone[k];
}

function hermite(x0: number, x1: number, y0: number, y1: number, m0: number, m1: number, x: number): number {
  const h = x1 - x0;
  const t = (x - x0) / h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m1;
}
