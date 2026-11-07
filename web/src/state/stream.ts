import { htmlBoot } from "./html-boot";
import { onlyRuntime, type Runtime } from "./runtime";
/**
 * A sequence too long to ride in the page, fetched as it plays.
 *
 * The page carries the first frame — the scene — and how the sites are cut up:
 * into tiles (an 8 Å brick of the first frame, or one molecule) and tiles into
 * groups. Everything else arrives from the kernel's loopback server, in two
 * kinds of piece (`cavitas/studio/streams.py` writes both):
 *
 * - a **chunk**, one group across one block of frames (fewer for a run of
 *   more than 174,762 sites), exact to a fraction of a milliangstrom, with
 *   each of its tiles' boxes at every frame, held as it arrived
 *   (`stream-pieces.ts`);
 * - a **pyramid block**, every tile's mean displacement from the first frame at
 *   every `2^level`-th frame. The coarsest level is the whole run in one piece,
 *   and it is asked for first;
 * - a **gaps block**, each step's worst framework displacement across one block,
 *   which is how the rail learns where the run breaks, block by block.
 *
 * So any frame can be drawn at once — each tile where the nearest sample the
 * pyramid holds put it — and it becomes exact group by group as its chunks
 * arrive, the groups the picture is drawing at full detail first. The frames
 * held are bounded in bytes, not in frames: a run of a hundred thousand frames
 * costs what is near the playhead. Every piece and every composed frame is
 * counted, and the bound is what the playhead needs: the chunk under it and
 * a second of chunks ahead at the rate it is moving, between `HOLD_FLOOR` and
 * `HOLD_CEILING`; a looping run whose every chunk fits under `HOLD_CEILING` is
 * held whole, so its first frames are there when its last have played. It
 * buffers as a video does (`stream-plan.ts`): what the
 * playhead needs is asked for first and never given up for room, a request the
 * playhead has left behind is cancelled, and what goes first when the bound is
 * reached is what lies behind the playhead, farthest first.
 *
 * This decides what is held; the pieces themselves are held where frames are composed (`stream-composer.ts`): on
 * the page's thread for a small run, in a worker for a large one, which hands back each frame as the texel buffer
 * a position texture uploads (`stream-texels.ts`).
 */
import { int32s, meteredFetcher, pieceFetcher } from "./stream-fetch";
import { storedFetcher, type HeldPiece } from "./frame-store";
import { chunksWanted, CURVE_CHUNKS, exactRuns, framesOf, onward, remoteness, type Aim } from "./stream-plan";
import { fillFor } from "./stream-fill";
import { openingFillHeld, startOpeningFill } from "./opening-fill";
import { arrivedShare, downloadRun } from "./stream-download";
import type { FrameStream, StreamDocument } from "./stream-types";
import { composerFor, OFF_THREAD_SITES } from "./stream-composer";
import { pieceHold, type HoldShape } from "./stream-hold";
import { noteOf, type HeldNote } from "./stream-pieces";
import { cpuFrames, texelWindow } from "./stream-texels";
import { shapeOf } from "../viewer/gl/positions";
/** What frames may cost the tab whatever the playhead needs: pieces, previews and composed frames together. */
const HOLD_FLOOR = 256 * 1024 * 1024;
/** What they may cost however large the run and however fast it plays. */
const HOLD_CEILING = 1024 * 1024 * 1024;
/** Seconds of playback asked for ahead of the playhead, at the rate it moves. */
const AHEAD_SECONDS = 1;
/**
 * Requests asked of the browser at once. It sends six to one host at a time and queues the rest, so the link
 * stays busy while the page's thread is drawing rather than waiting for it to ask for the next piece: at a
 * million sites a frame is 270 requests.
 */
const IN_FLIGHT = 64;
/** Frames composed ahead of the last one a picture reads, in the direction of play. */
const COMPOSED_AHEAD = 3;
/** A move of more frames than this between two bound frames is a seek, not a pace. */
const PACED_STEP = 8;
/** What a test may set the bound to (`window.__CAVITAS_STREAM_BUDGET__`, bytes), to fill it at a size SwiftShader draws fast. */
const BUDGET_SET = htmlBoot<number>("__CAVITAS_STREAM_BUDGET__");
/** Where a test may say where frames are composed (`window.__CAVITAS_COMPOSER__`): "worker" or "page", whatever the run's size. */
const COMPOSER_SET = htmlBoot<"worker" | "page">("__CAVITAS_COMPOSER__");
export function streamFor(
  doc: StreamDocument,
  count: number,
  sites: number,
  reference: Float32Array,
  runtime: Runtime = onlyRuntime(),
): FrameStream {
  const tileOf = int32s(doc.tileOf);
  const groupSites = int32s(doc.groupSites);
  const groupStarts = int32s(doc.groupStarts);
  const groupOfTile = int32s(doc.groupOfTile);
  const groups = groupStarts.length - 1;
  const block = doc.block;
  const span = doc.chunk ?? block;
  const chunks = new Map<string, HeldNote>();
  /** Single frames of a group, `frame/group`, which a seek asks for before the chunk they lie in. */
  const lone = new Map<string, HeldNote>();
  /** Whether the last plan asked for the frame under the playhead alone, its chunks to follow once it is exact. */
  let alone = false;
  /** Each pyramid block as it arrived. */
  const pyramid = new Map<string, ArrayBuffer>();
  const asked = new Set<string>();
  /** What the last plan asked for, which is never given up for room. */
  let planned = new Set<string>();
  const inFlight = new Map<string, AbortController>();
  let received = 0;
  const listeners = new Set<() => void>();
  let held = 0;
  let budget = HOLD_FLOOR;
  let queue: string[] = [];
  let wantedGroups: Uint8Array | null = null;
  let aimed = 0;
  let aimedAt = 0;
  let heading = 1;
  /** Frames a second the playhead has been moving, smoothed. */
  let pace = 0;
  let disposed = false;
  /** Whether the playhead loops (`loop`): the run's head then lies ahead of its tail. */
  let looping = false;
  const chunkCount = Math.ceil(count / span);
  /** Bumped whenever anything arrives, per chunk, and for the pyramid as a whole. */
  const arrivals = new Map<number, number>();
  let pyramidArrivals = 0;
  /** Bumped whenever which chunks are held, or which groups are wanted, changes. */
  let holding = 0;
  let buffered = { holding: -1, runs: [] as [number, number][] };
  const gapBlocks = new Set<number>();
  /** Each gaps block as it arrived, a few bytes a frame, kept so the frame store can write one it fell behind on. */
  const gapPieces = new Map<number, ArrayBuffer>();
  let gaps = { cuts: [] as number[], heard: 0 };
  const shape: HoldShape = { reference, tileOf, groupSites, groupStarts, tiles: doc.tiles, span, block, levels: doc.levels, shiftScale: doc.shiftScale };
  const [width, height] = shapeOf(sites);
  const offThread = COMPOSER_SET ? COMPOSER_SET === "worker" : sites >= OFF_THREAD_SITES;
  const texels = texelWindow(() => composer, version, width * height, sites, offThread ? { tiles: doc.tiles, tileOf, groupSites } : null);
  const composer = composerFor(shape, width * height, texels.composed, offThread, runtime);
  /** Off the page's thread, the pyramid alone, for a reader on the CPU asking for a frame no buffer on the page holds. */
  const preview = composer.offThread ? pieceHold(shape) : null;
  const cpu = cpuFrames(sites, version, texels, composer, preview);

  const blockOf = (frame: number) => Math.floor(frame / block);
  const chunkOf = (frame: number) => Math.floor(frame / span);
  const clamp = (index: number) => Math.max(0, Math.min(count - 1, Math.trunc(index)));
  const groupSize = (group: number) => groupStarts[group + 1] - groupStarts[group];
  /** From the kernel, the plan's pieces and the fill's, its rate measured over the last few seconds. */
  const { network, downloads } = meteredFetcher(pieceFetcher(doc, runtime));
  /**
   * A piece the picture needs going to the kernel first cancels what the fill has in flight; a frame alone whose
   * chunk the store turned out to keep is not asked for: the plan, made again, asks for the chunk.
   */
  const forPicture = async (path: string, signal: AbortSignal) => {
    const [kind, frame, group] = path.split("/");
    if (kind === "frame" && fetchPiece.kept(`chunk/${chunkOf(Number(frame))}/${group}`)) return setTimeout(() => disposed || plan()), null;
    return fill.yieldTo(), network(path, signal);
  };
  const fetchPiece = storedFetcher(forPicture, doc.run, { count, sites, groups, span }, (path) => composer.takes(path));
  fetchPiece.holding(heldPiece);
  const fill = fillFor({ count, sites, span, block, levels: doc.levels, groups, tiles: doc.tiles }, reference, groupSites, groupStarts, fetchPiece, network, {
    aim: () => aim(),
    wanted: () => wantedGroups,
    orderKey: () => `${holding}/${chunkOf(aimed)}/${Math.sign(heading || 1)}`,
    busy: () => queue.length > 0 || inFlight.size > 0,
    asks: (path) => inFlight.has(path),
  });
  /** Chunks asked for past the one under the playhead: a second of playback at its pace, at least the two frames the next gap's curve reads; a whole loop that fits. */
  const ahead = () => (holdsWholeRun() ? chunkCount : Math.min(16, Math.max(Math.ceil(2 / span), Math.ceil((pace * AHEAD_SECONDS) / span))));
  const aim = (): Aim => ({ frame: aimed, way: Math.sign(heading || 1), count, loop: looping });
  const wantedSites = () => (wantedGroups ? wantedGroups.reduce((total, on, group) => total + (on ? groupSize(group) : 0), 0) : groupStarts[groups]);
  const spanOf = (key: string) => framesOf(key, span, block);

  /** What the frames composed and the pyramid's preview cost beside the chunks. */
  const besideChunks = () => (doc.levels + 1) * block * doc.tiles * 12 + cpu.limit * sites * 12;
  /** What holding every chunk of the run costs, for the groups drawn in detail, beside a preview and the frames composed. */
  const wholeRun = () => chunkCount * span * wantedSites() * 6 + besideChunks();
  /** A loop whose every chunk fits under the ceiling (or the bound a test set) is held whole: each pass after the first plays from what is held. */
  const holdsWholeRun = () => looping && wholeRun() <= (BUDGET_SET ?? HOLD_CEILING);

  /**
   * The budget is what the plan asks for: the chunk under the playhead, the ones a second ahead of it and the
   * ones behind it the curve reads, for the groups drawn in detail, beside a preview and the frames composed.
   */
  function rebudget(): void {
    const needed = (ahead() + 4) * span * wantedSites() * 6 + besideChunks();
    budget = BUDGET_SET ?? Math.min(HOLD_CEILING, Math.max(HOLD_FLOOR, needed, holdsWholeRun() ? wholeRun() : 0));
  }

  /**
   * Give up pieces the plan does not ask for until what is held fits the budget, farthest from the playhead
   * first and whatever lies behind it before anything ahead (`remoteness`), chunks and previews alike. What
   * the plan asks for is never given up: what is just ahead is not starved by what was fetched before it.
   */
  function evict(): void {
    const playhead = aim();
    while (held + cpu.bytes + texels.bytes > budget) {
      let farthest: string | null = null;
      let distance = -1;
      const weigh = (key: string) => {
        if (planned.has(key)) return;
        const [first, last] = spanOf(key);
        const far = remoteness(first, last, playhead);
        if (far > distance) (distance = far), (farthest = key);
      };
      for (const key of chunks.keys()) weigh(`chunk/${key}`);
      for (const key of lone.keys()) weigh(`frame/${key}`);
      for (const key of pyramid.keys()) weigh(`shifts/${key}`);
      if (farthest === null) return;
      fetchPiece.leaving(farthest);
      const [kind, first, second] = (farthest as string).split("/");
      const key = `${first}/${second}`;
      if (kind === "chunk" || kind === "frame") {
        const pieces = kind === "chunk" ? chunks : lone;
        const index = kind === "chunk" ? Number(first) : chunkOf(Number(first));
        held -= pieces.get(key)!.bytes;
        pieces.delete(key);
        arrivals.set(index, (arrivals.get(index) ?? 0) + 1);
        holding += 1;
      } else {
        held -= pyramid.get(key)!.byteLength;
        pyramid.delete(key);
        preview?.drop(farthest);
        pyramidArrivals += 1;
      }
      composer.drop(farthest);
      asked.delete(farthest);
    }
  }

  function receive(path: string, bytes: ArrayBuffer): void {
    const view = new DataView(bytes);
    const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    if (magic === "CVC4") {
      const { index, group, note } = noteOf(bytes);
      const single = path.startsWith("frame/");
      const key = `${index}/${group}`;
      const pieces = single ? lone : chunks;
      held -= pieces.get(key)?.bytes ?? 0;
      pieces.set(key, { ...note, index, group });
      held += note.bytes;
      composer.receive(single ? `frame/${key}` : `chunk/${key}`, bytes);
      const under = single ? chunkOf(index) : index;
      arrivals.set(under, (arrivals.get(under) ?? 0) + 1);
      holding += 1;
      evict();
      if (alone && exact(aimed)) plan();
    } else if (magic === "CVS2") {
      const key = `${view.getUint32(4, true)}/${view.getUint32(8, true)}`;
      held += bytes.byteLength - (pyramid.get(key)?.byteLength ?? 0);
      pyramid.set(key, bytes);
      composer.receive(`shifts/${key}`, bytes);
      preview?.receive(`shifts/${key}`, bytes);
      pyramidArrivals += 1;
      evict();
    } else if (magic === "CVG1") {
      const blockIndex = view.getUint32(4, true);
      if (gapBlocks.has(blockIndex)) return;
      gapBlocks.add(blockIndex);
      gapPieces.set(blockIndex, bytes);
      const worst = new Float32Array(bytes.slice(12, 12 + view.getUint32(8, true) * 4));
      const cuts = [...gaps.cuts, ...[...worst.keys()].filter((at) => worst[at] > doc.matchTolerance).map((at) => blockIndex * block + at)];
      gaps = { cuts: cuts.sort((a, b) => a - b), heard: gapBlocks.size };
    } else {
      console.error(`cavitas: a frame piece at ${path} is neither a chunk, a pyramid block, nor a gaps block`);
      return;
    }
    for (const listener of listeners) listener();
  }

  /** A piece memory holds, as the kernel sent it, for the frame store to write when it has room. */
  function heldPiece(path: string): HeldPiece | null {
    const [kind, first, second] = path.split("/");
    const key = `${first}/${second}`;
    if (kind === "chunk" || kind === "frame") {
      const note = (kind === "chunk" ? chunks : lone).get(key);
      return note ? { length: note.length, bytes: () => composer.pack(path) } : null;
    }
    const buffer = kind === "shifts" ? pyramid.get(key) : kind === "gaps" ? gapPieces.get(Number(first)) : undefined;
    return buffer ? { length: buffer.byteLength, bytes: () => buffer } : null;
  }

  function pump(): void {
    if (openingFillHeld(runtime)) return;
    while (!disposed && inFlight.size < IN_FLIGHT && queue.length) {
      const path = queue.shift()!;
      if (asked.has(path)) continue;
      asked.add(path);
      const controller = new AbortController();
      inFlight.set(path, controller);
      void fetchPiece(path, controller.signal).then((bytes) => {
        if (inFlight.get(path) === controller) inFlight.delete(path);
        if (bytes && !disposed) {
          received += bytes.byteLength;
          receive(path, bytes);
        } else if (inFlight.get(path) === undefined) asked.delete(path);
        pump();
      });
    }
    fill.poke();
  }

  /**
   * What the playhead needs, most urgent first: the coarsest pyramid level, which places every frame at once;
   * while the frame under the playhead is not exact, that frame alone, group by group, so a seek or a drag
   * becomes exact in the time one frame takes to cross the link; then the chunks the playhead is in and is
   * coming to; then the finer levels around it and where the run breaks, which only a frame whose chunks are
   * late shows. At a million sites a pyramid block or a gaps block is seconds of the kernel's work, which the
   * chunks under the playhead do not wait behind.
   */
  function plan(): void {
    const next: string[] = [];
    const way = Math.sign(heading || 1);
    const shifts = (level: number) => `shifts/${level}/${Math.floor(aimed / (block * 2 ** level))}`;
    next.push(shifts(doc.levels));
    alone = !exact(aimed);
    if (alone) {
      // A chunk held or kept is the frame's piece, read whole rather than the frame asked of the kernel; one held
      // stays asked for, so it is not given up for room before the frame is exact.
      for (let group = 0; group < groups; group += 1) {
        if (wantedGroups && !wantedGroups[group]) continue;
        const chunk = `chunk/${chunkOf(aimed)}/${group}`;
        next.push(chunks.has(`${chunkOf(aimed)}/${group}`) || (!lone.has(`${aimed}/${group}`) && fetchPiece.kept(chunk)) ? chunk : `frame/${aimed}/${group}`);
      }
      settle(next, -1);
      return;
    }
    // The curve across a gap reads a frame on each side of it, two behind the frame aimed at and one past it,
    // so every chunk those four frames lie in is asked for with the one under the playhead: a frame drawn from
    // the preview at one end of a chunk would kink the curve where two chunks meet. Past those, as many ahead
    // as the budget holds.
    rebudget();
    const fits = Math.floor((budget - besideChunks()) / Math.max(1, span * wantedSites() * 6));
    const wanted = chunksWanted(aim(), span, ahead());
    for (const index of wanted.slice(0, Math.max(CURVE_CHUNKS, fits))) {
      for (let group = 0; group < groups; group += 1) if (!wantedGroups || wantedGroups[group]) next.push(`chunk/${index}/${group}`);
    }
    for (let level = doc.levels - 1; level >= Math.max(0, doc.levels - 3); level -= 1) next.push(shifts(level));
    for (const step of [0, 1]) {
      const blockIndex = blockOf(aimed) + step * way;
      if (blockIndex >= 0 && blockIndex * block < count) next.push(`gaps/${blockIndex}/0`);
    }
    settle(next, (ahead() + 1) * span);
  }

  /**
   * Ask for `next` in its order, and cancel each request in flight it does not ask for that lies further than
   * `reach` frames from the playhead: what the playhead has left behind or run past, and, while the frame under
   * it is fetched alone, everything not over it. Its connection is the frame's.
   */
  function settle(next: string[], reach: number): void {
    planned = new Set(next);
    for (const [path, controller] of inFlight) {
      if (planned.has(path)) continue;
      const [first, last] = spanOf(path);
      if (remoteness(first, last, aim()) > reach) {
        controller.abort();
        inFlight.delete(path);
        asked.delete(path);
      }
    }
    queue = next.filter((key) => !asked.has(key));
    pump();
  }

  /** Which frames are exact: every wanted group of their chunk is held. */
  function runs(): [number, number][] {
    if (buffered.holding === holding) return buffered.runs;
    const next = exactRuns(chunks.values(), [...lone.values()].map((piece) => piece.index), wantedGroups, groups, span, exact);
    const same = next.length === buffered.runs.length && next.every(([a, b], at) => a === buffered.runs[at][0] && b === buffered.runs[at][1]);
    buffered = { holding, runs: same ? buffered.runs : next };
    return buffered.runs;
  }

  /** Whether a group's piece at a frame is held: its chunk, or the frame alone. */
  function holds(frame: number, group: number): boolean {
    const index = chunkOf(frame);
    const chunk = chunks.get(`${index}/${group}`);
    return (chunk !== undefined && frame - index * span < chunk.frames) || lone.has(`${frame}/${group}`);
  }

  /**
   * Whether every group of a frame is held, and whether every group drawn in detail is: worked out once for what is
   * held now, since a played frame asks both of each of its four textures at every display frame.
   */
  const told = new Map<number, { holding: number; whole: boolean; exact: boolean }>();
  function tell(frame: number): { whole: boolean; exact: boolean } {
    const known = told.get(frame);
    if (known && known.holding === holding) return known;
    let whole = true;
    let isExact = true;
    for (let group = 0; group < groups; group += 1) {
      if (holds(frame, group)) continue;
      whole = false;
      if (!wantedGroups || wantedGroups[group]) isExact = false;
    }
    if (told.size > 64) told.clear();
    const made = { holding, whole, exact: isExact };
    told.set(frame, made);
    return made;
  }

  /** Changes whenever what the frame composes to does: what has arrived of its chunk, and the pyramid where a group of it is missing. */
  function version(frame: number): number {
    const own = (arrivals.get(chunkOf(frame)) ?? 0) * 1_000_000;
    return tell(frame).whole ? own : own + pyramidArrivals;
  }

  const exact = (frame: number): boolean => tell(frame).exact;

  plan();
  void fetchPiece.known().then(() => disposed || plan());
  startOpeningFill(runtime, () => { if (!disposed) { pump(); fill.start(); } });

  return {
    count,
    sites,
    tileOf, groupSites,
    tiles: doc.tiles,
    span,
    offThread: composer.offThread,
    frame: (index) => cpu.frame(clamp(index)),
    prepare: (frames, way) => texels.prepare(onward(frames.map(clamp), way, aim(), COMPOSED_AHEAD)),
    ready: (index) => texels.ready(clamp(index)),
    take: (index) => texels.take(clamp(index)),
    recycle: (data, reuse) => texels.recycle(data, reuse),
    onComposed: (listener) => texels.onComposed(listener),
    version,
    exact: (index) => exact(clamp(index)),
    stored(index) {
      const frame = clamp(index);
      for (let group = 0; group < groups; group += 1) {
        if ((wantedGroups && !wantedGroups[group]) || holds(frame, group)) continue;
        if (!fetchPiece.kept(`chunk/${chunkOf(frame)}/${group}`) && !fetchPiece.kept(`frame/${frame}/${group}`)) return false;
      }
      return true;
    },
    loop(on) {
      if (on === looping || disposed) return;
      looping = on;
      plan();
    },
    loopIfKept() {
      void fetchPiece.known().then(() => {
        for (let index = 0; index < chunkCount; index += 1) {
          for (let group = 0; group < groups; group += 1) if (!fetchPiece.kept(`chunk/${index}/${group}`)) return;
        }
        if (looping || disposed) return;
        looping = true;
        plan();
      });
    },
    aim(index, direction) {
      const frame = clamp(index);
      if (frame === aimed && Math.sign(direction) === Math.sign(heading)) return;
      const now = performance.now();
      // A loop's wrap is one step of its pace, not a seek.
      const step = looping ? Math.min(Math.abs(frame - aimed), count - Math.abs(frame - aimed)) : Math.abs(frame - aimed);
      pace = step > PACED_STEP || now - aimedAt > 1000 ? 0 : 0.8 * pace + (0.2 * step * 1000) / Math.max(1, now - aimedAt);
      aimedAt = now;
      aimed = frame;
      heading = direction || heading;
      plan();
    },
    want(levels) {
      let next: Uint8Array | null = null;
      if (levels) {
        next = new Uint8Array(groups);
        for (let tile = 0; tile < levels.length; tile += 1) if (levels[tile] > 0) next[groupOfTile[tile]] = 1;
      }
      if (next === wantedGroups || (next && wantedGroups && next.every((value, at) => value === wantedGroups![at]))) return;
      wantedGroups = next;
      holding += 1;
      plan();
    },
    onArrival(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get held() { return held + cpu.bytes + texels.bytes; },
    get budget() { return budget; },
    get gaps() { return gaps; },
    get buffered() { return runs(); },
    get received() { return received; },
    get requests() { return { inFlight: inFlight.size, queued: queue.length }; },
    get fill() { return fill.report; },
    async downloadAll(signal, progress) {
      const resume = fill.suspend();
      try { await downloadRun(fetchPiece, { count, span, block, levels: doc.levels, groups }, aim(), wantedGroups, network, signal, progress); }
      finally { resume(); }
    },
    groups,
    get detailGroups() { return wantedGroups ? wantedGroups.reduce((sum, on) => sum + on, 0) : groups; },
    downloadRate: () => downloads.perSecond(),
    arrivedShare: (frames) => arrivedShare({ count, groups }, frames, wantedGroups, groupSize, holds),
    dispose() {
      disposed = true;
      fill.stop();
      fetchPiece.close();
      for (const controller of inFlight.values()) controller.abort();
      inFlight.clear();
      listeners.clear();
      chunks.clear();
      lone.clear();
      pyramid.clear();
      gapPieces.clear();
      cpu.clear();
      texels.clear();
      preview?.clear();
      composer.stop();
    },
  };
}
