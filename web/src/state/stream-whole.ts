import { htmlBoot } from "./html-boot";
import { onlyRuntime, type Runtime } from "./runtime";
/**
 * A streamed run past the points path's threshold, fetched a whole frame at a time (`cavitas/studio/stream_whole.py`).
 *
 * A frame of such a run is drawn packed and every tile of it is listed while it plays, so nothing is gained by asking
 * for it group by group, and at 10.1 M sites a frame was 2,483 requests. Here a frame is one request of six bytes a site, already packed as the card decodes it, which
 * the composer's worker copies into the buffer it is lent (`stream-hold.ts`), and the gaps blocks still say where the
 * run breaks. No pyramid is asked for: a block of it was 220 MB at 10.1 M sites (287,000 tiles), held by the page and
 * the worker both, and a frame read from a disk beside the page arrives sooner than it would. Until a frame arrives
 * the picture stays where it is. What is held is bounded as `stream.ts` bounds it, in
 * frames rather than chunks: the frame under the playhead, the two behind it the curve reads and a second ahead at
 * the pace it plays, at least two, between `HOLD_FLOOR` and `HOLD_CEILING`, the composed frames counted; a loop that
 * fits under the ceiling is held whole. The browser's store keeps none of it: such a run is read from a kernel near
 * the page, whose own store is on its disk.
 */
import { int32s, meteredFetcher, pieceFetcher } from "./stream-fetch";
import { remoteness, type Aim } from "./stream-plan";
import type { FrameStream, StreamDocument } from "./stream-types";
import { composerFor, floatlessFor } from "./stream-composer";
import { pieceHold, type HoldShape } from "./stream-hold";
import { cpuFrames, texelWindow } from "./stream-texels";
import { inTurn, restfulness } from "./stream-read";
import { composeWhole, readBoxes, readWhole, type BlockBoxes } from "./stream-whole-frames";
import { shapeOf } from "../viewer/gl/positions";
import { streamFor } from "./stream";
import { storedFetcher, type Fetcher } from "./frame-store";
import { downloadPieces } from "./stream-download";

const GiB = 2 ** 30;
/**
 * What frames held whole may cost, with the composed frames: 256 MiB on a machine reporting 8 GB of memory or less,
 * and an eighth of what it reports above that (`navigator.deviceMemory`). Every desktop Chrome caps the figure it
 * reports at 8, so a laptop holds a few frames ahead of the playhead and reads the rest from the kernel beside it;
 * a browser that reports more holds a larger loop whole after its first pass, and reads nothing again.
 */
export function wholeBound(deviceMemory: number | undefined = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory): number {
  const memory = deviceMemory ?? 8;
  return memory > 8 ? (memory * GiB) / 8 : GiB / 4;
}
const HOLD_CEILING = wholeBound();
const HOLD_FLOOR = Math.min(GiB / 4, HOLD_CEILING);
const AHEAD_SECONDS = 1;
/** Whole frames asked of the kernel at once: one arriving while the next is asked, and two more for a fast link. */
const WHOLE_IN_FLIGHT = 4;
/** Frames composed ahead of the last one a picture reads, in the direction of play. */
const COMPOSED_AHEAD = 3;
const PACED_STEP = 8;
const BUDGET_SET = htmlBoot<number>("__CAVITAS_STREAM_BUDGET__");

/** The stream a run's page reads: whole frames where the kernel serves them and the run is drawn packed, else `streamFor`'s. */
export function frameStreamFor(doc: StreamDocument, count: number, sites: number, reference: Float32Array, runtime: Runtime = onlyRuntime()): FrameStream {
  const composer = htmlBoot<"worker" | "page">("__CAVITAS_COMPOSER__") ?? "worker";
  return doc.whole && floatlessFor(sites, composer === "worker") ? wholeStreamFor(doc, count, sites, reference, runtime) : streamFor(doc, count, sites, reference, runtime);
}

export function wholeStreamFor(doc: StreamDocument, count: number, sites: number, reference: Float32Array, runtime: Runtime = onlyRuntime()): FrameStream {
  const tileOf = int32s(doc.tileOf);
  const groupSites = int32s(doc.groupSites);
  const groupStarts = int32s(doc.groupStarts);
  const groups = groupStarts.length - 1;
  const block = doc.block;
  const shape: HoldShape = { reference, tileOf, groupSites, groupStarts, tiles: doc.tiles, span: 1, block, levels: doc.levels, shiftScale: doc.shiftScale };
  const [width, height] = shapeOf(sites);
  const texels = texelWindow(() => composer, version, width * height, sites, { tiles: doc.tiles, tileOf, groupSites });
  // The worker places frames held whole and nothing else: it is handed no first frame, sites or groups, which at
  // 10.1 M sites were 200 MB of copies beside the page's own.
  const nothing = { reference: new Float32Array(0), tileOf: new Int32Array(0), groupSites: new Int32Array(0), groupStarts: Int32Array.of(0) };
  const composer = composerFor({ ...shape, ...nothing }, width * height, texels.composed, true, runtime);
  const preview = pieceHold(shape);
  const cpu = cpuFrames(sites, version, texels, composer, preview);
  const { network, downloads } = meteredFetcher(pieceFetcher(doc, runtime));
  let cached: Fetcher | null = null;
  /**
   * Where the worker fetches whole frames and boxes itself, so the page's thread never holds their bytes.
   * A page whose pieces come over a notebook's comm, which a worker cannot reach, fetches them itself.
   */
  const served = doc.urls.length ? new URL(`${doc.urls[0]}/${doc.token}/`, location.href) : null;
  let workerFetches = Boolean(!runtime.boot.__CAVITAS_SOURCE__ && composer.fetch && served && /^https?:$/.test(served.protocol));
  async function fetchPiece(path: string, signal: AbortSignal): Promise<{ size: number; head: ArrayBuffer; bytes: ArrayBuffer | null } | null> {
    if (!cached && workerFetches && !path.startsWith("gaps/")) {
      const fetched = await composer.fetch!(path, new URL(path, served!).href, signal);
      if (fetched) {
        downloads.add(fetched.bytes);
        return { size: fetched.bytes, head: fetched.head, bytes: null };
      }
      if (signal.aborted) return null;
      workerFetches = false;
    }
    const bytes = await (cached ?? network)(path, signal);
    return bytes && { size: bytes.byteLength, head: bytes, bytes };
  }
  const frameBytes = 16 + sites * 6;

  /** Frames held whole, and their bytes; each block's boxes, which its frames are 65535ths of, and theirs. */
  const held = new Map<number, number>();
  const boxesHeld = new Map<number, number>();
  const blockOf = (frame: number) => Math.floor(frame / block);
  /** Whether a frame is held whole with its block's boxes, so the worker can place it. */
  const has = (frame: number) => held.has(frame) && boxesHeld.has(blockOf(frame));
  const asked = new Set<string>();
  const inFlight = new Map<string, AbortController>();
  const listeners = new Set<() => void>();
  let planned = new Set<string>();
  let queue: string[] = [];
  let heldBytes = 0;
  let received = 0;
  let budget = HOLD_FLOOR;
  let aimed = 0;
  let aimedAt = 0;
  let heading = 1;
  let pace = 0;
  let looping = false;
  let disposed = false;
  let arrivals = 0;
  let buffered = { at: -1, runs: [] as [number, number][] };
  const gapBlocks = new Set<number>();
  let gaps = { cuts: [] as number[], heard: 0 };

  const clamp = (index: number) => Math.max(0, Math.min(count - 1, Math.trunc(index)));
  const aim = (): Aim => ({ frame: aimed, way: Math.sign(heading || 1), count, loop: looping });
  const wrap = (frame: number) => (looping ? ((frame % count) + count) % count : frame);
  /** What the bound holds beside the frames fetched whole: the frames composed or read on the CPU, as they stand. */
  const besideFrames = () => cpu.bytes + texels.bytes;
  const holdsWholeRun = () => looping && count * frameBytes + boxesBytes() + besideFrames() <= (BUDGET_SET ?? HOLD_CEILING);
  const boxesBytes = () => Math.ceil(count / block) * (16 + doc.tiles * 32);
  const ahead = () => (holdsWholeRun() ? count : Math.max(2, Math.ceil(pace * AHEAD_SECONDS)));
  const exact = has;
  function version(frame: number): number {
    return has(frame) ? 1 : 0;
  }

  function rebudget(): void {
    const needed = (ahead() + 3) * frameBytes + besideFrames();
    budget = BUDGET_SET ?? Math.min(HOLD_CEILING, Math.max(HOLD_FLOOR, needed, holdsWholeRun() ? count * frameBytes + boxesBytes() + besideFrames() : 0));
  }

  function evict(): void {
    const playhead = aim();
    while (heldBytes + cpu.bytes + texels.bytes > budget) {
      let farthest: string | null = null;
      let distance = -1;
      const weigh = (key: string, first: number, last: number) => {
        if (planned.has(key)) return;
        const far = remoteness(first, last, playhead);
        if (far > distance) (distance = far), (farthest = key);
      };
      for (const frame of held.keys()) weigh(`whole/${frame}/0`, frame, frame);
      for (const index of boxesHeld.keys()) weigh(`boxes/${index}/0`, index * block, (index + 1) * block - 1);
      if (farthest === null) return;
      const [kind, first] = (farthest as string).split("/");
      const from = kind === "whole" ? held : boxesHeld;
      heldBytes -= from.get(Number(first))!;
      from.delete(Number(first));
      arrivals += 1;
      composer.drop(farthest);
      asked.delete(farthest);
    }
  }

  /** A piece that arrived: its length, its first bytes, and its bytes where the page fetched it rather than the worker. */
  function receive(size: number, head: ArrayBuffer, bytes: ArrayBuffer | null): void {
    const view = new DataView(head);
    const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    if (magic === "CVW2" || magic === "CVB1") {
      const [into, kind] = magic === "CVW2" ? [held, "whole"] : [boxesHeld, "boxes"];
      const index = view.getUint32(4, true);
      heldBytes += size - (into.get(index) ?? 0);
      into.set(index, size);
      arrivals += 1;
      if (bytes) composer.receive(`${kind}/${index}/0`, bytes);
      evict();
    } else if (magic === "CVG1") {
      const index = view.getUint32(4, true);
      if (gapBlocks.has(index)) return;
      gapBlocks.add(index);
      const worst = new Float32Array(head.slice(12, 12 + view.getUint32(8, true) * 4));
      const cuts = [...gaps.cuts, ...[...worst.keys()].filter((at) => worst[at] > doc.matchTolerance).map((at) => index * block + at)];
      gaps = { cuts: cuts.sort((a, b) => a - b), heard: gapBlocks.size };
    } else return;
    for (const listener of listeners) listener();
  }

  function pump(): void {
    ask();
    picture.rest();
  }

  function ask(): void {
    while (!disposed && queue.length) {
      const path = queue[0];
      const wholes = [...inFlight.keys()].filter((key) => key.startsWith("whole/")).length;
      if (path.startsWith("whole/") && wholes >= WHOLE_IN_FLIGHT) return;
      queue.shift();
      if (asked.has(path)) continue;
      asked.add(path);
      const controller = new AbortController();
      inFlight.set(path, controller);
      void fetchPiece(path, controller.signal).then((arrived) => {
        if (inFlight.get(path) === controller) inFlight.delete(path);
        if (arrived && !disposed) {
          received += arrived.size;
          receive(arrived.size, arrived.head, arrived.bytes);
        } else if (inFlight.get(path) === undefined) asked.delete(path);
        pump();
      });
    }
  }

  /**
   * The boxes of the blocks the frames below lie in; the frame under the playhead and those its next step reads; then
   * as many ahead as the bound holds; and where the run breaks.
   */
  function plan(): void {
    rebudget();
    const way = Math.sign(heading || 1);
    const next: string[] = [];
    const fits = Math.max(5, Math.floor((budget - besideFrames()) / frameBytes));
    // The frame under the playhead and those its next step reads (`playback-buffer.ts` `mayMove`) first.
    const frames = [aimed, aimed + way, aimed + 2 * way, aimed - way, aimed - 2 * way];
    for (let step = 3; step <= ahead(); step += 1) frames.push(aimed + step * way);
    const wanted = [...new Set(frames.map(wrap))].filter((frame) => frame >= 0 && frame < count).slice(0, fits);
    for (const index of new Set(wanted.map(blockOf))) next.push(`boxes/${index}/0`);
    for (const frame of wanted) next.push(`whole/${frame}/0`);
    for (const step of [0, 1]) {
      const index = Math.floor(aimed / block) + step * way;
      if (index >= 0 && index * block < count) next.push(`gaps/${index}/0`);
    }
    planned = new Set(next);
    for (const [path, controller] of inFlight) {
      if (planned.has(path)) continue;
      controller.abort();
      inFlight.delete(path);
      asked.delete(path);
    }
    const holds = (key: string) => (key.startsWith("whole/") ? held : key.startsWith("boxes/") ? boxesHeld : null)?.has(Number(key.split("/")[1]));
    queue = next.filter((key) => !asked.has(key) && !holds(key));
    pump();
  }

  const picture = restfulness(() => !disposed && (queue.length > 0 || inFlight.size > 0));
  let readBlock: BlockBoxes | null = null;
  /** One frame exact for a reader that is not the picture, as `stream-read.ts` reads a run cut into groups. */
  const read = inTurn(async (frame, signal) => {
    const arrived = async (path: string): Promise<ArrayBuffer> => {
      await picture.idle();
      signal.throwIfAborted();
      const bytes = await (cached ?? network)(path, signal);
      signal.throwIfAborted();
      if (!bytes) throw new Error(`cavitas: frame ${frame} did not arrive`);
      return bytes;
    };
    const boxes = readBlock?.block === blockOf(frame) ? readBlock : (readBlock = readBoxes(await arrived(`boxes/${blockOf(frame)}/0`)));
    const out = new Float32Array(sites * 3);
    composeWhole(readWhole(await arrived(`whole/${frame}/0`)), boxes, tileOf, groupSites, out, 3);
    return out;
  });

  function runs(): [number, number][] {
    if (buffered.at === arrivals) return buffered.runs;
    const sorted = [...held.keys()].filter(has).sort((a, b) => a - b);
    const made: [number, number][] = [];
    for (const frame of sorted) {
      const last = made[made.length - 1];
      if (last && last[1] === frame - 1) last[1] = frame;
      else made.push([frame, frame]);
    }
    buffered = { at: arrivals, runs: made };
    return made;
  }

  plan();

  return {
    count,
    sites,
    tileOf, groupSites,
    tiles: doc.tiles,
    span: 1,
    offThread: true,
    frame: (index) => cpu.frame(clamp(index)),
    read: (index, signal) => read(clamp(index), signal),
    // Only frames held whole are composed: composed from the pyramid, a frame not yet here cost the worker its
    // floats and packing, and was composed again on arriving.
    prepare: (frames, way) => {
      const list = frames.map(clamp).filter(has);
      const last = list[list.length - 1] ?? aimed;
      for (let step = 1; step <= COMPOSED_AHEAD; step += 1) {
        const frame = wrap(last + step * Math.sign(way || 1));
        if (frame >= 0 && frame < count && has(frame)) list.push(frame);
      }
      texels.prepare(list);
    },
    ready: (index) => texels.ready(clamp(index)),
    take: (index) => texels.take(clamp(index)),
    recycle: (data, reuse) => texels.recycle(data, reuse),
    onComposed: (listener) => texels.onComposed(listener),
    version,
    exact: (index) => exact(clamp(index)),
    stored: () => false,
    loop(on) {
      if (on === looping || disposed) return;
      looping = on;
      plan();
    },
    loopIfKept() {},
    aim(index, direction) {
      const frame = clamp(index);
      if (frame === aimed && Math.sign(direction) === Math.sign(heading)) return;
      const now = performance.now();
      const step = looping ? Math.min(Math.abs(frame - aimed), count - Math.abs(frame - aimed)) : Math.abs(frame - aimed);
      pace = step > PACED_STEP || now - aimedAt > 1000 ? 0 : 0.8 * pace + (0.2 * step * 1000) / Math.max(1, now - aimedAt);
      aimedAt = now;
      aimed = frame;
      heading = direction || heading;
      plan();
    },
    want() {},
    onArrival(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get held() { return heldBytes + cpu.bytes + texels.bytes; },
    get budget() { return budget; },
    get gaps() { return gaps; },
    get buffered() { return runs(); },
    get received() { return received; },
    get requests() { return { inFlight: inFlight.size, queued: queue.length }; },
    get fill() { return { phase: "off" as const, bytes: 0, pieces: 0, yields: 0, began: 0, ended: 0 }; },
    async downloadAll(signal, progress) {
      cached ??= storedFetcher(network, doc.run, { count, sites, groups, span: 1 });
      const paths: string[] = [];
      for (let index = 0; index * block < count; index += 1) paths.push(`boxes/${index}/0`, `gaps/${index}/0`);
      for (let frame = 0; frame < count; frame += 1) paths.push(`whole/${frame}/0`);
      await downloadPieces(cached, paths, network, signal, progress);
    },
    groups,
    detailGroups: groups,
    downloadRate: () => downloads.perSecond(),
    arrivedShare: (frames) => (frames.length ? frames.filter(has).length / frames.length : 1),
    dispose() {
      disposed = true;
      cached?.close();
      for (const controller of inFlight.values()) controller.abort();
      inFlight.clear();
      picture.rest();
      listeners.clear();
      held.clear();
      boxesHeld.clear();
      cpu.clear();
      texels.clear();
      preview.clear();
      composer.stop();
    },
  };
}
