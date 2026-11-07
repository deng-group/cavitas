import { htmlBoot } from "../state/html-boot";
/**
 * What playback did, for a test to read: every frame it bound to the card and
 * whether that frame was exact when bound, every clock tick's steps, when it
 * waited for a fetched sequence's frames, and what each display frame showed.
 *
 * Kept only when a test asks, by setting `window.__CAVITAS_PROBE__` before the
 * page loads; otherwise `probe` is null and each recording site costs one
 * null check. What it answers holds whatever else the machine is doing, which
 * a frame's wall-clock time does not: whether the playhead kept the rate asked
 * of it, and whether any frame drawn was one whose data had not arrived.
 */
import { presentReport } from "./present-profile";

export interface Probe {
  /** Work counts for forced-frame diagnostics, independent of machine speed. */
  work: Record<string, number>;
  /** Chronological phase end time, name and duration; drained by forced-frame benchmarks. */
  trace: [number, import("./present-profile").Phase, number][];
  /** Whether each checked plan could be reused. */
  planChecks: boolean[];
  /** `[ms, frame, exact]`: a frame bound to the card, and whether all of it had arrived. */
  bound: [number, number, boolean][];
  /** `[ms, steps, rate]`: a clock tick that moved the playhead `steps` frames, at `rate` frames a second. */
  ticks: [number, number, number][];
  /** `[ms, waiting]`: the playhead began, or stopped, waiting for a fetched sequence's frames from the kernel. */
  waits: [number, boolean][];
  /** `[ms, holding]`: the same for frames the browser's store keeps, which the playhead waits for with no spinner. */
  quiet: [number, boolean][];
  /**
   * `[ms, how, from, to, phase]`: what a display frame of playback showed. `how` is `curve` (the in-between
   * `phase` of the way from `from` to `to`), `frame` (`from` drawn outright) or `held` (nothing drawn: the
   * picture on screen stays).
   */
  shown: [number, "curve" | "frame" | "held", number, number, number][];
  /**
   * How many times the page's own thread walked every site of a fetched frame, by what for: `compose` (a frame
   * composed from its pieces), `decode` (a piece read on arrival), `pack` (a piece written back for the frame
   * store), `frame` (a frame's xyz taken out of its texels for a reader on the CPU). A large run composes in a
   * worker, so while it plays from what is held each stays where it was.
   */
  mainLoops: Record<string, number>;
  /** The time of every clock tick while playing: the presents, whose spacing is the present cadence. */
  presents: number[];
  /** `[ms, callMs, bytes, what]`: a slice of a staged frame sent to the card (`gl/slice-upload.ts`), how long the call took, and what it did. */
  uploads: [number, number, number, string][];
  /** The time of every step held because a frame it needed was not on the card when it was due: a missed deadline. */
  missed: number[];
  /**
   * `[ms, error, half]`, with `window.__CAVITAS_CHECK_DECODE__` set before the page loads: a packed frame decoded on
   * the card, read back, its largest error on any axis against its floats, and half its largest tile's step.
   */
  decoded: [number, number, number][];
  /** `[ms, frame, composeMs, packMs, worker]`: a frame a composer finished, what composing and packing it cost there, and which worker. */
  composed: [number, number, number, number, number][];
  /** Each composed frame's stages in the worker, and the ms from its posting to its arrival on the page. */
  stages: { freshMs: number; placeMs: number; boxesMs: number; packMs: number; fresh: boolean; fused: boolean; transferMs: number }[];
  /**
   * `[ms, counted, visible, bricks, drawn, full, share]`: a detail plan made (`gl/detail.ts`): whether it counted atoms
   * to bury bricks, the bricks in view, all bricks, the bricks drawn, whether every row was drawn, and the share of
   * the scene's quads drawn.
   */
  plans: [number, boolean, number, number, number, boolean, number][];
  /** Bricks a kept plan left out that a plan made again drew: 0, or a frame drew less than it must have. */
  planMisses: number;
  /** Each present's milliseconds on the page by phase, named by its `t` (`lib/present-profile.ts`). */
  phases: ({ t: number } & Partial<Record<import("./present-profile").Phase, number>>)[];
  /** `[present, pass, ms]`: the card's milliseconds for a pass of a present, where the browser times passes. */
  gpu: [number, string, number][];
  /** `[ms, frame]`: a frame asked of a composer. */
  asked: [number, number][];
  /** `[ms, frame, slices]`: a staged frame swapped into a slot, and the slices it was sent in. */
  swaps: [number, number, number][];
}

const LONGEST = 20_000;

const makeProbe = (): Probe => ({ work: {}, trace: [], planChecks: [], bound: [], ticks: [], waits: [], quiet: [], shown: [], mainLoops: {}, presents: [], uploads: [], missed: [], decoded: [], composed: [], asked: [], swaps: [], stages: [], phases: [], gpu: [], planMisses: 0, plans: [] });

export let probe: Probe | null = htmlBoot("__CAVITAS_PROBE__") ? makeProbe() : null;

/** Scope diagnostic collection to a command; ordinary drawing stays uninstrumented. */
export function captureProbe(): { value: Probe; stop(): void } {
  const previous = probe;
  const value = probe = makeProbe();
  return { value, stop() { probe = previous; } };
}

export function recordWork(name: string, count: number): void {
  if (probe) probe.work[name] = (probe.work[name] ?? 0) + count;
}

export function recordBound(frame: number, exact: boolean): void {
  if (probe && probe.bound.length < LONGEST) probe.bound.push([performance.now(), frame, exact]);
}

export function recordTick(steps: number, rate: number): void {
  if (probe && probe.ticks.length < LONGEST) probe.ticks.push([performance.now(), steps, rate]);
}

export function recordWait(waiting: boolean, quietly = false): void {
  const list = quietly ? probe?.quiet : probe?.waits;
  if (list && list.length < LONGEST) list.push([performance.now(), waiting]);
}

export function recordShown(how: "curve" | "frame" | "held", from: number, to: number, phase: number): void {
  if (probe && probe.shown.length < LONGEST) probe.shown.push([performance.now(), how, from, to, phase]);
}

export function recordPresent(): void {
  if (probe && probe.presents.length < LONGEST) probe.presents.push(performance.now());
}

export function recordUpload(callMs: number, bytes: number, what = "floats"): void {
  if (probe && probe.uploads.length < LONGEST) probe.uploads.push([performance.now(), callMs, bytes, what]);
}

/** Whether a packed frame decoded on the card is read back and checked against its floats (`recordDecoded`). */
export const checksDecode = Boolean(probe) && Boolean(htmlBoot("__CAVITAS_CHECK_DECODE__"));

export function recordDecoded(error: number, half: number): void {
  if (probe && probe.decoded.length < LONGEST) probe.decoded.push([performance.now(), error, half]);
}

/** The largest difference on any axis between the first `sites` texels of two xyzw buffers. */
export function largestError(a: Float32Array, b: Float32Array, sites: number): number {
  let most = 0;
  for (let site = 0; site < sites; site += 1) {
    for (let axis = 0; axis < 3; axis += 1) most = Math.max(most, Math.abs(a[site * 4 + axis] - b[site * 4 + axis]));
  }
  return most;
}

export function recordComposed(frame: number, composeMs: number, packMs: number, worker = 0): void {
  if (probe && probe.composed.length < LONGEST) probe.composed.push([performance.now(), frame, composeMs, packMs, worker]);
}

export function recordStages(stages: Omit<Probe["stages"][number], "transferMs">, transferMs: number): void {
  if (probe && probe.stages.length < LONGEST) probe.stages.push({ ...stages, transferMs });
}

export function recordAsked(frame: number): void {
  if (probe && probe.asked.length < LONGEST) probe.asked.push([performance.now(), frame]);
}

export function recordSwap(frame: number, slices: number): void {
  if (probe && probe.swaps.length < LONGEST) probe.swaps.push([performance.now(), frame, slices]);
}

/** A brick a kept plan left out that the plan made again draws (`gl/detail.ts`, `__CAVITAS_CHECK_PLAN__`). */
export function recordPlan(counted: boolean, visible: number, bricks: number, drawn: number, full: boolean, share: number): void {
  if (probe && probe.plans.length < LONGEST) probe.plans.push([performance.now(), counted, visible, bricks, drawn, full, share]);
}

export function recordPlanMiss(): void {
  if (probe) probe.planMisses += 1;
}

export function recordMissed(): void {
  if (probe && probe.missed.length < LONGEST) probe.missed.push(performance.now());
}

const quantile = (values: number[], share: number): number | null => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] : null;
};

/**
 * What the probe holds since `from` (ms), summed: the present cadence (p50, p99), the clock against the rate asked
 * (frames advanced, frames the rate asked for over the same time, and the drift between them as a share), the
 * slices sent (calls, p50, p99 and longest milliseconds, bytes a frame bound) and the deadlines missed.
 */
export function playbackReport(from = 0) {
  if (!probe) return null;
  const presents = probe.presents.filter((time) => time >= from);
  const gaps = presents.slice(1).map((time, at) => time - presents[at]);
  const ticks = probe.ticks.filter(([time]) => time >= from);
  const advanced = ticks.reduce((sum, [, steps]) => sum + steps, 0);
  const seconds = presents.length > 1 ? (presents[presents.length - 1] - presents[0]) / 1000 : 0;
  const asked = (ticks[0]?.[2] ?? 0) * seconds;
  const uploads = probe.uploads.filter(([time]) => time >= from);
  const calls = uploads.map(([, ms]) => ms);
  const bound = probe.bound.filter(([time]) => time >= from).length;
  return {
    presents: { count: presents.length, p50: quantile(gaps, 0.5), p99: quantile(gaps, 0.99) },
    clock: { advanced, asked, drift: asked ? (advanced - asked) / asked : null },
    uploads: { calls: uploads.length, p50: quantile(calls, 0.5), p99: quantile(calls, 0.99), longest: quantile(calls, 1),
      bytesPerFrame: bound ? uploads.reduce((sum, [, , bytes]) => sum + bytes, 0) / bound : null,
      slowest: [...uploads].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([time, ms, bytes, what]) => ({ at: Math.round(time), ms, bytes, what })) },
    missed: probe.missed.filter((time) => time >= from).length,
    perPresent: presentReport(from),
    planMisses: probe.planMisses,
    plans: planReport(from),
    worker: workerReport(from),
    ...swapReport(from, presents),
  };
}

/** The plans made since `from`: how many, how many counted atoms, how many drew every row, and the share of quads drawn. */
function planReport(from: number) {
  const plans = probe!.plans.filter(([time]) => time >= from);
  const shares = plans.map(([, , , , , , share]) => share);
  return { made: plans.length, counted: plans.filter(([, counted]) => counted).length, full: plans.filter(([, , , , , full]) => full).length,
    share: { p50: quantile(shares, 0.5), min: quantile(shares, 0) }, last: plans[plans.length - 1] ?? null };
}

const mean = (values: number[]): number | null => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/**
 * The composers' cost a frame (compose and pack, p50 and p99 ms), how many workers there were, and what they can
 * give: one worker's frames a second at its mean cost, and all of them together.
 */
function workerReport(from: number) {
  const composed = probe!.composed.filter(([time]) => time >= from);
  const compose = composed.map(([, , ms]) => ms);
  const packing = composed.map(([, , , ms]) => ms);
  const each = mean(composed.map(([, , a, b]) => a + b));
  const workers = new Set(composed.map(([, , , , worker]) => worker)).size;
  const span = composed.length > 1 ? (composed[composed.length - 1][0] - composed[0][0]) / 1000 : 0;
  return {
    frames: composed.length, workers,
    composeMs: { p50: quantile(compose, 0.5), p99: quantile(compose, 0.99) },
    packMs: { p50: quantile(packing, 0.5), p99: quantile(packing, 0.99) },
    msPerFrame: each, oneWorkerFramesPerSecond: each ? 1000 / each : null,
    allWorkersFramesPerSecond: each ? (1000 / each) * Math.max(1, workers) : null,
    composedPerSecond: span ? composed.length / span : null,
    stages: stageReport(composed.length),
  };
}

/** The p50 of each stage over the last `count` frames composed, and how many were fresh buffers or packed from floats. */
function stageReport(count: number) {
  const stages = probe!.stages.slice(-count);
  const p50 = (key: "freshMs" | "placeMs" | "boxesMs" | "packMs" | "transferMs") => quantile(stages.map((stage) => stage[key]), 0.5);
  return {
    freshMs: p50("freshMs"), placeMs: p50("placeMs"), boxesMs: p50("boxesMs"), packMs: p50("packMs"), transferMs: p50("transferMs"),
    freshBuffers: stages.filter((stage) => stage.fresh).length, fromFloats: stages.filter((stage) => !stage.fused).length,
  };
}

/** Slices a swapped frame was sent in, and the presents between a frame's last asking and its swap. */
function swapReport(from: number, presents: number[]) {
  const swaps = probe!.swaps.filter(([time]) => time >= from);
  const waits: number[] = [];
  for (const [time, frame] of swaps) {
    let asked = -1;
    for (const [when, which] of probe!.asked) if (which === frame && when <= time) asked = when;
    if (asked < 0) continue;
    let count = 0;
    for (const present of presents) if (present > asked && present <= time) count += 1;
    waits.push(count);
  }
  return {
    slicesPerFrame: mean(swaps.map(([, , slices]) => slices)),
    presentsAskToSwap: { p50: quantile(waits, 0.5), p99: quantile(waits, 0.99), mean: mean(waits) },
  };
}

export function recordMainLoop(kind: "compose" | "decode" | "pack" | "frame"): void {
  if (probe) probe.mainLoops[kind] = (probe.mainLoops[kind] ?? 0) + 1;
}
