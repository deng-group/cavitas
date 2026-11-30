import { htmlBoot } from "./html-boot";
import { inflated } from "./stream-reads";
import { makePieceFetchWorker } from "./piece-fetch-worker-factory";
import type { PieceFetchReply, PieceFetchRequest } from "./piece-fetch.worker";
/**
 * A run's pieces fetched off the page's thread (`piece-fetch.worker.ts`). At a million sites a frame is 270 responses,
 * and each one the page fetched itself cost its thread several tasks (the loader's, the body's data pipe, the
 * promise): while a run was first fetched those held the compositor's begin-frame back by 50 to 100 ms at a time
 * (`spec/rendering/md60.md`, 2026-11-29). From the worker each piece is one message, its bytes transferred.
 *
 * `window.__CAVITAS_FETCH_WORKER__ = false`, read once at boot, fetches on the page's thread, as a page without
 * workers does.
 */

/** A piece's answer: whether the server answered ok, and its bytes when it did. A failed fetch rejects, as `fetch` does. */
export interface PieceAnswer {
  ok: boolean;
  bytes: ArrayBuffer | null;
}

const ASKED = htmlBoot("__CAVITAS_FETCH_WORKER__") !== false;

let worker: Worker | null | undefined;
let asked = 0;
const waiting = new Map<number, { resolve: (answer: PieceAnswer) => void; reject: (error: Error) => void }>();

/** The page's one fetch worker, started at its first piece; null where the page cannot start one. */
function fetchWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = ASKED && typeof Worker !== "undefined" ? makePieceFetchWorker() : null;
  } catch {
    worker = null;
  }
  if (worker) worker.onmessage = (event: MessageEvent<PieceFetchReply>) => {
    const { id, ok, bytes, failed } = event.data;
    const pending = waiting.get(id);
    waiting.delete(id);
    if (failed) pending?.reject(new Error("cavitas: a piece's fetch failed"));
    else pending?.resolve({ ok, bytes });
  };
  return worker;
}

/** `url` fetched on the page's thread, as before: its bytes inflated where they are still gzipped. */
async function fetchHere(url: string, signal: AbortSignal): Promise<PieceAnswer> {
  const response = await fetch(url, { signal });
  return { ok: response.ok, bytes: response.ok ? await inflated(await response.arrayBuffer()) : null };
}

/**
 * The piece at `url`, fetched by the worker where there is one, else here. Rejects where the fetch failed or was
 * cancelled, as `fetch` does.
 */
export function fetchPiece(url: string, signal: AbortSignal): Promise<PieceAnswer> {
  const off = fetchWorker();
  if (!off) return fetchHere(url, signal);
  if (signal.aborted) return Promise.reject(new DOMException("cancelled", "AbortError"));
  asked += 1;
  const id = asked;
  return new Promise<PieceAnswer>((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    // Absolute: an inline worker's own address is a blob, which a relative one would be read against.
    off.postMessage({ kind: "fetch", id, url: new URL(url, location.href).href } satisfies PieceFetchRequest);
    signal.addEventListener("abort", () => {
      if (!waiting.delete(id)) return;
      off.postMessage({ kind: "abort", id } satisfies PieceFetchRequest);
      reject(new DOMException("cancelled", "AbortError"));
    }, { once: true });
  });
}
