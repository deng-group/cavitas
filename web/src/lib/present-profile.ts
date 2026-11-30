import { probe } from "./probe";

/**
 * What each present cost, by phase, for a test or a benchmark to read (`window.__CAVITAS_PROBE__`): the page's
 * milliseconds in the clock's tick and the parts of it, the upload, the draw's planning and its submission, a
 * composed frame's arrival; and the card's milliseconds per pass where the browser times passes.
 *
 * A present is named by `document.timeline.currentTime`, the same in every task until the next animation frame,
 * so work done for one picture in several tasks (a frame's arrival, the tick, a draw) counts against one present.
 */

/**
 * The page's phases, each timed where it runs; `tick` holds `ready`, `advance` and `between`, `between` holds `draw`,
 * `draw` holds `plan` and `render`; `plan` holds `depth` (the deepest atom, `gl/coverage.ts` `leastPixels`) and
 * `detail` (`gl/detail.ts` `plan`), and `detail` holds `bricks` (each brick placed and culled), `bury` (the opaque
 * atoms counted onto the screen) and `lists` (the rows drawn, written and sent). `hooks` holds the before-draw callbacks'
 * parts (`viewport-lifecycle.tsx`): `hook-layers` (engine layers, dashes, hull order), `hook-stand` (the camera stood and
 * the structure's depth measured: `stand-bricks` from brick boxes, `stand-points` from every point, `stand-reach` the camera
 * stood on it), `hook-fog`, `hook-text` (the text overlay planned and painted), `hook-badges`,
 * `hook-outline` and `hook-edge`. Under WebGPU, `render` holds `lay` (WebGL's frame laid without drawing), `items`
 * (the meshes WebGPU draws, found and ordered) and `submit` (the frame encoded and submitted).
 */
export const PHASES = ["tick", "ready", "advance", "between", "hooks", "hook-layers", "hook-stand", "stand-bricks", "stand-points", "stand-reach", "hook-fog", "hook-text", "hook-badges", "hook-outline",
  "hook-edge", "holds", "draw", "plan", "depth", "detail", "bricks", "bury", "lists", "render", "lay", "items", "upload", "arrival", "submit"] as const;
export type Phase = (typeof PHASES)[number];

const presentOf = (): number => {
  const time = typeof document === "undefined" ? null : document.timeline?.currentTime;
  return typeof time === "number" ? time : -1;
};

/** Add `ms` of `phase` to the present now being made. */
export function addPhase(phase: Phase, ms: number): void {
  if (!probe) return;
  if (probe.trace.length < 20_000) probe.trace.push([performance.now(), phase, ms]);
  const t = presentOf();
  const phases = probe.phases;
  let last = phases[phases.length - 1];
  if (!last || last.t !== t) {
    if (phases.length >= 20_000) return;
    last = { t };
    phases.push(last);
  }
  last[phase] = (last[phase] ?? 0) + ms;
}

/** Run `work`, adding its milliseconds to `phase`; without a probe, run it. */
export function timed<T>(phase: Phase, work: () => T): T {
  if (!probe) return work();
  const began = performance.now();
  try {
    return work();
  } finally {
    addPhase(phase, performance.now() - began);
  }
}

/** The card's milliseconds for `pass` of the present now being made (`gpu-timer.ts`, `gpu/backend.ts`). */
export function addGpu(pass: string, ms: number, present = presentOf()): void {
  if (!probe || probe.gpu.length >= 20_000) return;
  probe.gpu.push([present, pass, ms]);
}

/** The present a GPU timing that resolves later belongs to. */
export const currentPresent = presentOf;

const quantile = (values: number[], share: number): number | null => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] : null;
};
const round = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);

/**
 * Since `from` ms: per phase, the presents it ran in and its p50, p99 and mean ms a present; per GPU pass, the frames
 * timed and the p50 and p99 of a frame's sum.
 */
export function presentReport(from = 0) {
  if (!probe) return null;
  const phases = probe.phases.filter((entry) => entry.t >= from);
  const page: Record<string, { presents: number; p50: number | null; p99: number | null; mean: number | null }> = {};
  for (const name of PHASES) {
    const values = phases.map((entry) => entry[name] ?? 0);
    const ran = values.filter((value) => value > 0).length;
    page[name] = { presents: ran, p50: round(quantile(values, 0.5)), p99: round(quantile(values, 0.99)),
      mean: round(values.length ? values.reduce((a, b) => a + b, 0) / values.length : null) };
  }
  const sums = new Map<string, Map<number, number>>();
  for (const [t, pass, ms] of probe.gpu) {
    if (t < from) continue;
    const byPresent = sums.get(pass) ?? new Map<number, number>();
    byPresent.set(t, (byPresent.get(t) ?? 0) + ms);
    sums.set(pass, byPresent);
  }
  const gpu: Record<string, { frames: number; p50: number | null; p99: number | null }> = {};
  for (const [pass, byPresent] of sums) {
    const values = [...byPresent.values()];
    gpu[pass] = { frames: values.length, p50: round(quantile(values, 0.5)), p99: round(quantile(values, 0.99)) };
  }
  return { presents: phases.length, page, gpu };
}
