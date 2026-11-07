import { validateStreamResource } from "../core/validation";
import { onlyRuntime, type Runtime } from "./runtime";
import type { Source } from "../library/types";
import { resourceFor } from "../library/source";
import { fromBase64 } from "../document/codec";
/** How a fetched sequence's pieces (`stream.ts`) come from the kernel. */

import { commFetcher } from "../lib/comm-fetch";
import { notifyFailure } from "../ui/Notice";

export function int32s(base64: string): Int32Array {
  const bytes = fromBase64(base64);
  return new Int32Array(bytes.buffer, 0, bytes.length / 4);
}

/**
 * A piece's bytes. The server says they are gzipped (`Content-Encoding`), so the browser's network process has
 * inflated them before the page sees them; a piece still in gzip's own wrapping is inflated here.
 */
async function unpacked(response: Response): Promise<ArrayBuffer> {
  const bytes = await response.arrayBuffer();
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** Over the notebook widget's comm when this page is in one (`lib/comm-fetch.ts`), else from the served route. */
export function pieceFetcher(doc: { token: string; urls: string[] }, runtime: Runtime = onlyRuntime()): (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null> {
  const source = runtime.boot.__CAVITAS_SOURCE__ as Source | undefined;
  if (source) return async (path, signal) => {
    try { const bytes = await source.read(resourceFor(path), signal); validateStreamResource(path, bytes); return bytes; }
    catch (error) {
      if (signal.aborted) return null;
      (runtime.boot.__CAVITAS_ERROR__ as ((error: unknown) => void) | undefined)?.(error);
      return null;
    }
  };
  const served = servedFetcher(doc, runtime);
  return commFetcher(doc, served) ?? served;
}

/**
 * Fetch one piece by its path under the stream's token, from the first of `urls` that answers and from that
 * one after; null when cancelled or when nothing answers.
 */
function servedFetcher(doc: { token: string; urls: string[] }, runtime: Runtime): (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null> {
  let base: string | null = null;
  let warned = false;
  return async (path, signal) => {
    const candidates = base ? [base] : doc.urls;
    for (const candidate of candidates) {
      try {
        const response = await fetch(`${candidate}/${doc.token}/${path}`, { signal });
        if (!response.ok) continue;
        base = candidate;
        return await unpacked(response);
      } catch {
        // Cancelled, the next address, or nothing: a page that cannot reach
        // the kernel draws its first frame and the pyramid it managed to get.
        if (signal.aborted) return null;
      }
    }
    if (!base && !warned) {
      // Said once: nothing will arrive, and the page should say why rather
      // than play one frame a hundred thousand times.
      warned = true;
      notifyFailure("This run's frames come from the kernel, which this page cannot reach — open its window to play", runtime);
    }
    return null;
  };
}

/** Seconds of arrivals a download rate is taken over. */
const RATE_SECONDS = 3;

/** Bytes that arrived, and the rate they arrived at over the last `RATE_SECONDS`. */
export function byteMeter(now = () => performance.now()) {
  const arrivals: [number, number][] = [];
  let first = -1;
  let lastAt = -1;
  let lastBytes = 0;
  const forget = (at: number) => {
    while (arrivals.length && arrivals[0][0] < at - RATE_SECONDS * 1000) arrivals.shift();
  };
  return {
    add(bytes: number) {
      const at = now();
      if (first < 0) first = at;
      lastAt = at;
      lastBytes = bytes;
      arrivals.push([at, bytes]);
      forget(at);
    },
    /**
     * Bytes a second: over the whole window once the meter has run that long, else over the time since its first
     * arrival. Once the window has emptied, the last piece's bytes over the quiet time since it, so the figure
     * decays rather than snapping to zero while the run is still filling.
     */
    perSecond(): number {
      const at = now();
      forget(at);
      if (arrivals.length) {
        const bytes = arrivals.reduce((sum, [, size]) => sum + size, 0);
        return bytes / Math.max(0.5, Math.min(RATE_SECONDS, (at - first) / 1000));
      }
      return lastBytes ? lastBytes / Math.max(0.5, (at - lastAt) / 1000) : 0;
    },
  };
}

/** `fetcher` with the bytes it brings counted in `downloads`. */
export function meteredFetcher(fetcher: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>) {
  const downloads = byteMeter();
  const network = async (path: string, signal: AbortSignal) => {
    const bytes = await fetcher(path, signal);
    if (bytes) downloads.add(bytes.byteLength);
    return bytes;
  };
  return { network, downloads };
}
