import { htmlBoot } from "./html-boot";
/**
 * Where a fetched sequence's frames are composed: on the page's own thread for a small run, in a worker for a
 * large one (`stream-composer.worker.ts`), the pieces held wherever the composing is done.
 *
 * On the thread that also draws, once a present was late the playhead skipped on, every frame the curve read was
 * new at the next present, and the page spiralled down. In a worker that work is beside the drawing, and a frame
 * comes back as the texel buffer a position texture uploads, which the page lends the worker again when the
 * texture lets it go.
 */
import { makeComposerWorker } from "./composer-worker-factory";
import { onlyRuntime, type Runtime } from "./runtime";
import { pieceHold, type HoldShape } from "./stream-hold";
import { recordAsked, recordComposed, recordMainLoop, recordStages } from "../lib/probe";
import { timed } from "../lib/present-profile";
import type { FrameData } from "../viewer/gl/packed-positions";
import { pointsFrom } from "../viewer/points/eligible";

/**
 * Runs of at least this many sites are composed in a worker. Below it composing a frame on the page's thread lets a
 * seek draw its frame in the same animation frame.
 */
export const OFF_THREAD_SITES = 65_536;

/**
 * Whether a run is drawn packed past the points path's threshold, composed off the page's thread
 * (`viewer/points/frames.ts`), so the kernel's whole frames are read for it (`stream-whole.ts`). Every buffer a worker
 * is lent holds its packing alone (`packed-positions.ts`); at 10.1 M sites a buffer counted with its floats was
 * 223 MB, and the window's buffers left the bound no room for the pieces the playhead needed.
 */
export const floatlessFor = (sites: number, offThread: boolean): boolean => offThread && sites >= pointsFrom;

export type ComposerRequest =
  | { kind: "start"; shape: HoldShape; texels: number; fromFloats: boolean }
  | { kind: "piece"; path: string; bytes: ArrayBuffer }
  | { kind: "drop"; path: string }
  | { kind: "compose"; frame: number; version: number; into: ArrayBuffer | null }
  | { kind: "pack"; id: number; path: string }
  | { kind: "fetch"; id: number; path: string; url: string }
  | { kind: "abort"; id: number }
  | { kind: "stop" };

export type ComposerReply =
  | { kind: "composed"; frame: number; version: number; data: ArrayBuffer; boxes: ArrayBuffer; composeMs: number; packMs: number; stages: ComposeStages }
  | { kind: "packed"; id: number; bytes: ArrayBuffer | null }
  | { kind: "fetched"; id: number; bytes: number; head: ArrayBuffer | null };

/** What a piece the worker fetched itself came to: its length and its first sixteen bytes, which name it. */
export interface Fetched {
  bytes: number;
  head: ArrayBuffer;
}

/**
 * Where a frame's time in the worker went: a fresh buffer made (none lent, or one too small), the sites placed
 * (packed as the chunks hold them where `fused`, else composed as floats), the tiles' boxes, the pack from floats;
 * and when it was posted, on the wall clock, so the page can time the transfer.
 */
export interface ComposeStages {
  freshMs: number;
  placeMs: number;
  boxesMs: number;
  packMs: number;
  fresh: boolean;
  fused: boolean;
  sentAt: number;
}

/** A composed frame: its floats on the page's thread, its packed buffer from a worker (`FrameData`). */
export type Composed = (frame: number, version: number, data: FrameData, boxes: Float32Array) => void;

export interface Composer {
  /** Whether frames are composed off the page's thread, so `composeHere` cannot. */
  readonly offThread: boolean;
  /** Hand over a piece that arrived. Off the page's thread the bytes are the worker's from then on. */
  receive(path: string, bytes: ArrayBuffer): void;
  /** Whether `receive` takes the bytes of the piece at `path` away from the page (transferred to the worker). */
  takes(path: string): boolean;
  drop(path: string): void;
  /** Compose `frame` as it stands at `version` into `into` (texels × 4) or a new buffer; `composed` hears it. */
  compose(frame: number, version: number, into: FrameData | null): void;
  /** Compose `frame` on this thread into `out`, `stride` floats a site; false where the pieces are elsewhere. */
  composeHere(frame: number, out: Float32Array, stride: number): boolean;
  /** A held chunk or frame alone as the kernel sent it, for the frame store; null if it is not held. */
  pack(path: string): Promise<ArrayBuffer | null>;
  /**
   * Off the page's thread, fetch the piece at `path` from `url` into the worker's hold, the page's thread never
   * touching its bytes; null if it did not come, or was cancelled.
   */
  fetch?(path: string, url: string, signal: AbortSignal): Promise<Fetched | null>;
  stop(): void;
}

/**
 * A composer for a run of `shape`, whose texel buffers are `texels × 4` floats; off the page's thread if `offThread`.
 */
export function composerFor(shape: HoldShape, texels: number, composed: Composed, offThread: boolean, runtime: Runtime = onlyRuntime()): Composer {
  if (offThread) {
    try {
      return workerComposer(shape, texels, composed, runtime);
    } catch (error) {
      // A page that cannot start a worker composes on its own thread, as a small run does.
      console.warn("cavitas: frames are composed on the page's thread, since a worker could not be started", error);
    }
  }
  return hereComposer(shape, texels, composed);
}

function freshTexels(texels: number): Float32Array {
  const data = new Float32Array(texels * 4);
  for (let texel = 0; texel < texels; texel += 1) data[texel * 4 + 3] = 1;
  return data;
}

function hereComposer(shape: HoldShape, texels: number, composed: Composed): Composer {
  const hold = pieceHold(shape);
  return {
    offThread: false,
    receive: (path, bytes) => {
      recordMainLoop("decode");
      hold.receive(path, bytes);
    },
    takes: () => false,
    drop: (path) => hold.drop(path),
    compose(frame, version, into) {
      const data = into instanceof Float32Array && into.length >= texels * 4 ? into : freshTexels(texels);
      recordMainLoop("compose");
      hold.compose(frame, data, 4);
      composed(frame, version, data, hold.boxes(frame));
    },
    composeHere(frame, out, stride) {
      recordMainLoop("compose");
      hold.compose(frame, out, stride);
      return true;
    },
    pack: (path) => {
      recordMainLoop("pack");
      return Promise.resolve(hold.pack(path));
    },
    stop: () => hold.clear(),
  };
}

/** A chunk, a frame alone, a frame whole or a block's boxes, which a worker is handed rather than sent a copy of. */
const handedOver = (path: string) => ["chunk/", "frame/", "whole/", "boxes/"].some((kind) => path.startsWith(kind));

function workerComposer(shape: HoldShape, texels: number, composed: Composed, runtime: Runtime): Composer {
  const factory = runtime.boot.__CAVITAS_WORKER_FACTORY__ as (() => Worker) | undefined;
  const worker = factory ? factory() : makeComposerWorker();
  const packing = new Map<number, (bytes: ArrayBuffer | null) => void>();
  const fetching = new Map<number, (fetched: Fetched | null) => void>();
  let asked = 0;
  let stopped = false;
  const send = (message: ComposerRequest, transfer: Transferable[] = []) => {
    if (!stopped) worker.postMessage(message, transfer);
  };
  worker.onmessage = (event: MessageEvent<ComposerReply>) => {
    const message = event.data;
    if (stopped) return;
    if (message.kind === "composed") {
      recordComposed(message.frame, message.composeMs, message.packMs);
      recordStages(message.stages, performance.now() + performance.timeOrigin - message.stages.sentAt);
    }
    if (message.kind === "composed") {
      timed("arrival", () => composed(message.frame, message.version, message.data, new Float32Array(message.boxes)));
    }
    else if (message.kind === "fetched") {
      fetching.get(message.id)?.(message.head ? { bytes: message.bytes, head: message.head } : null);
      fetching.delete(message.id);
    } else {
      packing.get(message.id)?.(message.bytes);
      packing.delete(message.id);
    }
  };
  worker.onerror = (event) => {
    const error = new Error(`cavitas: the frame composer failed: ${event.message}`);
    (runtime.boot.__CAVITAS_ERROR__ as ((error: unknown) => void) | undefined)?.(error);
    console.error(error);
  };
  // The first frame, the sites' tiles and groups are the worker's own copies, each of itself alone: a view is cloned
  // with the whole buffer under it, and the first frame can be a view on every column the scene document carries.
  const { reference, tileOf, groupSites, groupStarts } = shape;
  send({ kind: "start", shape: { ...shape, reference: reference.slice(), tileOf: tileOf.slice(), groupSites: groupSites.slice(), groupStarts: groupStarts.slice() }, texels,
    fromFloats: Boolean(htmlBoot("__CAVITAS_PACK_FROM_FLOATS__")) });
  return {
    offThread: true,
    // A chunk or a frame alone is handed over, not copied: a copy of every piece passed through the page's
    // allocator. The frame store writes one it had not written
    // yet from the worker's hold. A pyramid block, which the page keeps too, is copied.
    receive: (path, bytes) => send({ kind: "piece", path, bytes }, handedOver(path) ? [bytes] : []),
    takes: handedOver,
    drop: (path) => send({ kind: "drop", path }),
    compose(frame, version, into) {
      recordAsked(frame);
      const buffer = into instanceof ArrayBuffer ? into : null;
      send({ kind: "compose", frame, version, into: buffer }, buffer ? [buffer] : []);
    },
    composeHere: () => false,
    fetch(path, url, signal) {
      asked += 1;
      const id = asked;
      return new Promise((resolve) => {
        fetching.set(id, resolve);
        send({ kind: "fetch", id, path, url });
        signal.addEventListener("abort", () => {
          send({ kind: "abort", id });
          fetching.delete(id);
          resolve(null);
        }, { once: true });
      });
    },
    pack(path) {
      asked += 1;
      const id = asked;
      return new Promise((resolve) => {
        packing.set(id, resolve);
        send({ kind: "pack", id, path });
      });
    },
    stop() {
      send({ kind: "stop" });
      stopped = true;
      for (const resolve of packing.values()) resolve(null);
      packing.clear();
      for (const resolve of fetching.values()) resolve(null);
      fetching.clear();
      worker.terminate();
    },
  };
}
