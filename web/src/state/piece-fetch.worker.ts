/**
 * Fetches a run's pieces off the page's thread (`piece-fetch.ts` asks): each response read whole, inflated where it is
 * still in gzip's wrapping, and its bytes handed back to the page by transfer, one message a piece. The page's thread
 * then pays one task a piece instead of the several its own fetch costs it (`spec/rendering/md60.md`).
 */
import { inflated } from "./stream-reads";

/** What the page asks: a piece fetched by its id, or that fetch cancelled. */
export type PieceFetchRequest = { kind: "fetch"; id: number; url: string } | { kind: "abort"; id: number };
/** What the worker answers: the bytes of an answer that was ok, null for one that was not, or the fetch failed. */
export type PieceFetchReply = { id: number; ok: boolean; bytes: ArrayBuffer | null; failed?: boolean };

const fetching = new Map<number, AbortController>();
const reply = (message: PieceFetchReply, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void }).postMessage(message, transfer);

/** Fetch `url` for request `id` and answer once its bytes are read; a cancelled fetch answers nothing. */
async function fetchPiece(id: number, url: string): Promise<void> {
  const controller = new AbortController();
  fetching.set(id, controller);
  try {
    const response = await fetch(url, { signal: controller.signal });
    const bytes = response.ok ? await inflated(await response.arrayBuffer()) : null;
    if (fetching.delete(id)) reply({ id, ok: response.ok, bytes }, bytes ? [bytes] : []);
  } catch {
    if (fetching.delete(id)) reply({ id, ok: false, bytes: null, failed: true });
  }
}

self.onmessage = (event: MessageEvent<PieceFetchRequest>) => {
  const message = event.data;
  if (message.kind === "fetch") void fetchPiece(message.id, message.url);
  else {
    fetching.get(message.id)?.abort();
    fetching.delete(message.id);
  }
};
