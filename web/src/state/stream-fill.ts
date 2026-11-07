/**
 * The background fill (`spec/rendering/frame-cache.md`): from the moment a run opens, every piece of it the
 * browser's store does not keep is fetched from the kernel behind the picture and written to the store, never held
 * in memory, so that once it has finished no zoom, turn, cut or seek of the run asks the kernel for anything.
 *
 * It yields to the plan (`stream.ts`): it starts nothing while the plan has a piece queued or in flight, what it
 * has in flight is cancelled the moment a piece the picture needs goes to the kernel, and it asks for pieces only
 * when the page is idle. It keeps at most
 * `FILL_REQUESTS` pieces and `FILL_WINDOW` bytes in flight. It fills the groups nearest those drawn in detail first
 * and, within a group, the frames nearest the playhead first.
 */

import type { Fetcher } from "./frame-store";
import { whenIdle } from "./frame-store-turns";
import { remoteness, type Aim } from "./stream-plan";

/**
 * Pieces the fill asks the kernel for at once: the six the browser sends to a host together. Every one is cancelled
 * the moment a piece the picture needs goes to the kernel, so the plan never waits behind them.
 */
const FILL_REQUESTS = 6;
/** Bytes the fill may have fetched and not yet written. */
const FILL_WINDOW = 32 * 1024 * 1024;
/** Passes over the run that may end with a piece not kept before the fill gives up until the page opens again. */
const FILL_PASSES = 3;
const RETRY_MS = 2000;

export interface FillShape {
  count: number;
  span: number;
  block: number;
  levels: number;
  groups: number;
}

export interface FillReport {
  /** `waiting` until the run first plays; `off` when the store cannot hold the whole run or keeps nothing. */
  phase: "waiting" | "filling" | "done" | "off";
  /** Bytes and pieces the fill fetched and kept. */
  bytes: number;
  pieces: number;
  /** Times a piece the picture needed cancelled what the fill had in flight. */
  yields: number;
  /** When it began and ended, by `performance.now()`; 0 until then. */
  began: number;
  ended: number;
}

/** Each group's centre in the first frame, `groups × 3`. */
export function groupCentres(reference: Float32Array, groupSites: Int32Array, groupStarts: Int32Array): Float64Array {
  const groups = groupStarts.length - 1;
  const centres = new Float64Array(groups * 3);
  for (let group = 0; group < groups; group += 1) {
    const first = groupStarts[group];
    const last = groupStarts[group + 1];
    for (let member = first; member < last; member += 1) {
      for (let axis = 0; axis < 3; axis += 1) centres[group * 3 + axis] += reference[groupSites[member] * 3 + axis];
    }
    for (let axis = 0; axis < 3; axis += 1) centres[group * 3 + axis] /= Math.max(1, last - first);
  }
  return centres;
}

/**
 * The groups in the order the fill takes them: those drawn in detail first, then the rest by how near their centre
 * lies to the nearest drawn in detail; by number where every group or none is drawn in detail.
 */
export function groupsByNearness(centres: Float64Array, wanted: Uint8Array | null): number[] {
  const groups = centres.length / 3;
  const order = Array.from({ length: groups }, (_, group) => group);
  const near = wanted ? order.filter((group) => wanted[group]) : [];
  if (!near.length || near.length === groups) return order;
  const distance = new Float64Array(groups);
  for (const group of order) {
    if (wanted![group]) continue;
    let nearest = Infinity;
    for (const other of near) {
      const dx = centres[group * 3] - centres[other * 3];
      const dy = centres[group * 3 + 1] - centres[other * 3 + 1];
      const dz = centres[group * 3 + 2] - centres[other * 3 + 2];
      nearest = Math.min(nearest, dx * dx + dy * dy + dz * dz);
    }
    distance[group] = nearest;
  }
  return order.sort((a, b) => distance[a] - distance[b] || a - b);
}

/**
 * Every piece a plan may ask for, in the order the fill fetches it: every pyramid block of the levels the plan
 * reads and every gaps block, which are small; then every chunk, group by group in `groups`' order, the chunks of
 * each nearest the playhead first.
 */
export function fillOrder(shape: FillShape, aim: Aim, groups: readonly number[]): string[] {
  const order: string[] = [];
  for (let level = shape.levels; level >= Math.max(0, shape.levels - 3); level -= 1) {
    const stride = shape.block * 2 ** level;
    for (let index = 0; index * stride < shape.count; index += 1) order.push(`shifts/${level}/${index}`);
  }
  for (let index = 0; index * shape.block < shape.count; index += 1) order.push(`gaps/${index}/0`);
  const chunks = Array.from({ length: Math.ceil(shape.count / shape.span) }, (_, index) => index);
  const far = (index: number) => remoteness(index * shape.span, index * shape.span + shape.span - 1, aim);
  chunks.sort((a, b) => far(a) - far(b) || a - b);
  for (const group of groups) for (const index of chunks) order.push(`chunk/${index}/${group}`);
  return order;
}

export interface FillHands {
  /** The pieces in the order to fetch them, and a key that changes when that order does. */
  order(): string[];
  orderKey(): string;
  /** Whether the store has the piece nowhere yet. */
  missing(path: string): boolean;
  /** Fetch the piece into the store: its bytes once kept, null if not. */
  fill(path: string, signal: AbortSignal): Promise<number | null>;
  /** What the browser lets the origin use beyond what it uses, and what the whole run costs. */
  room(): Promise<number | null>;
  wholeBytes: number;
  /** Whether the plan has a piece queued or in flight. */
  busy(): boolean;
  /** What a piece is expected to cost before it arrives. */
  estimate(path: string): number;
}

export function backgroundFill(hands: FillHands) {
  const report: FillReport = { phase: "waiting", bytes: 0, pieces: 0, yields: 0, began: 0, ended: 0 };
  const inFlight = new Map<string, { controller: AbortController; bytes: number }>();
  let order: string[] = [];
  let key = "";
  let cursor = 0;
  let windowBytes = 0;
  let missed = 0;
  let passes = 0;
  let started = false;
  let stopped = false;
  let ready = false;
  let suspended = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  let asked = false;
  /** Pieces are asked for when the page is idle, so the fill's work never follows a busy frame of the picture. */
  function poke(): void {
    if (asked || !ready || stopped || report.phase !== "filling") return;
    asked = true;
    whenIdle(() => ((asked = false), next()));
  }

  function next(): void {
    if (!ready || stopped || suspended || report.phase !== "filling" || hands.busy()) return;
    const now = hands.orderKey();
    if (now !== key) (key = now), (order = hands.order()), (cursor = 0);
    while (inFlight.size < FILL_REQUESTS && windowBytes < FILL_WINDOW) {
      while (cursor < order.length && (inFlight.has(order[cursor]) || !hands.missing(order[cursor]))) cursor += 1;
      if (cursor < order.length) launch(order[cursor++]);
      else return passed();
    }
  }

  function passed(): void {
    if (inFlight.size) return;
    if (!missed) return void ((report.phase = "done"), (report.ended = performance.now()));
    missed = 0;
    passes += 1;
    if (passes >= FILL_PASSES) return void (report.phase = "off");
    cursor = 0;
    retry = setTimeout(poke, RETRY_MS);
  }

  function launch(path: string): void {
    const controller = new AbortController();
    const bytes = hands.estimate(path);
    inFlight.set(path, { controller, bytes });
    windowBytes += bytes;
    void hands.fill(path, controller.signal).then((kept) => {
      if (inFlight.get(path)?.controller === controller) inFlight.delete(path), (windowBytes -= bytes);
      if (kept !== null) (report.bytes += kept), (report.pieces += 1);
      else if (!controller.signal.aborted) missed += 1;
      poke();
    });
  }

  return {
    report,
    suspend(): () => void {
      suspended = true;
      for (const { controller } of inFlight.values()) controller.abort();
      inFlight.clear();
      windowBytes = 0;
      cursor = 0;
      return () => { suspended = false; poke(); };
    },
    /** The run has played: begin once the store says it has room for the whole run. */
    start(): void {
      if (started) return;
      started = true;
      void hands.room().then((room) => {
        if (stopped) return;
        ready = true;
        if (room === null || room < hands.wholeBytes) return void (report.phase = "off");
        report.phase = "filling";
        report.began = performance.now();
        poke();
      });
    },
    poke,
    /** A piece the picture needs is going to the kernel: what the fill has in flight is cancelled, and asked again later. */
    yieldTo(): void {
      if (!inFlight.size) return;
      report.yields += 1;
      for (const { controller } of inFlight.values()) controller.abort();
      inFlight.clear();
      windowBytes = 0;
      cursor = 0;
    },
    stop(): void {
      stopped = true;
      clearTimeout(retry);
      for (const { controller } of inFlight.values()) controller.abort();
      inFlight.clear();
    },
  };
}

/** A stream's fill (`stream.ts`): its pieces through `fetcher`'s store, from `network`, never into memory. */
export function fillFor(
  shape: FillShape & { sites: number; tiles: number },
  reference: Float32Array,
  groupSites: Int32Array,
  groupStarts: Int32Array,
  fetcher: Fetcher,
  network: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>,
  plan: { aim(): Aim; wanted(): Uint8Array | null; orderKey(): string; busy(): boolean; asks(path: string): boolean },
) {
  let centres: Float64Array | null = null;
  return backgroundFill({
    order: () => fillOrder(shape, plan.aim(), groupsByNearness((centres ??= groupCentres(reference, groupSites, groupStarts)), plan.wanted())),
    orderKey: plan.orderKey,
    missing: (path) => fetcher.missing(path) && !plan.asks(path),
    fill: (path, signal) => fetcher.fill(path, signal, network),
    room: () => fetcher.room(),
    wholeBytes: shape.count * shape.sites * 6 + 2 * shape.count * shape.tiles * 12,
    busy: () => plan.busy(),
    estimate: (path) => {
      const group = Number(path.split("/")[2]);
      return path.startsWith("chunk/") ? shape.span * (groupStarts[group + 1] - groupStarts[group]) * 6 : 64 * 1024;
    },
  });
}
