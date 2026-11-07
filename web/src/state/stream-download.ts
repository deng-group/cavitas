/** Explicit full-run caching. Only a few pieces are held while the persistent store writes them. */
import { useFrameStore, type Fetcher } from "./frame-store";
import type { FrameStream } from "./stream-types";
import { fillOrder, type FillShape } from "./stream-fill";
import type { Aim } from "./stream-plan";

export interface DownloadProgress { done: number; total: number; viewDone: number; viewTotal: number }
export type DownloadAll = (signal: AbortSignal, progress: (value: DownloadProgress) => void) => Promise<void>;

export function arrivedShare(stream: Pick<FrameStream, "count" | "groups">, frames: readonly number[], wanted: Uint8Array | null,
  size: (group: number) => number, holds: (frame: number, group: number) => boolean): number {
  let [needed, arrived] = [0, 0];
  for (const frame of frames.filter((at) => at >= 0 && at < stream.count)) {
    for (let group = 0; group < stream.groups; group += 1) {
      if (!wanted || wanted[group]) (needed += size(group)), (arrived += holds(frame, group) ? size(group) : 0);
    }
  }
  return needed ? arrived / needed : 1;
}

export async function downloadPieces(
  fetcher: Fetcher, paths: readonly string[],
  network: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>,
  signal: AbortSignal, progress: (value: DownloadProgress) => void,
  viewpoint: readonly string[] = paths,
): Promise<void> {
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort(signal.reason);
  signal.addEventListener("abort", abort, { once: true });
  const pending = controller.signal;
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await fetcher.known();
    pending.throwIfAborted();
    const room = await fetcher.room();
    if (room === null) throw new Error("This run cannot be cached. Check browser storage and the run identity in Cache.");
    const view = new Set(viewpoint);
    // Saved pieces count regardless of request order or which writer commits them.
    const report = () => progress({
      done: paths.reduce((done, path) => done + Number(fetcher.kept(path)), 0), total: paths.length,
      viewDone: viewpoint.reduce((done, path) => done + Number(fetcher.kept(path)), 0), viewTotal: viewpoint.length,
    });
    report();
    timer = setInterval(report, 250);
    const writing = async (path: string) => {
      while (!fetcher.kept(path) && !fetcher.missing(path) && useFrameStore.getState().status === "ready") {
        pending.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      pending.throwIfAborted();
    };
    const stage = async (pieces: readonly string[]) => {
      let cursor = 0;
      const worker = async () => {
        while (cursor < pieces.length) {
          pending.throwIfAborted();
          const path = pieces[cursor++];
          await writing(path);
          if (!fetcher.kept(path)) {
            const kept = await fetcher.fill(path, pending, network);
            pending.throwIfAborted();
            if (kept === null) await writing(path);
            if (kept === null && !fetcher.kept(path)) {
              const { reason } = useFrameStore.getState();
              throw new Error(reason || "Could not cache all frames. Check the connection and free cache space, then retry.");
            }
          }
          report();
        }
      };
      // Two pieces at a time also bounds the largest whole-frame downloads.
      const tasks = [worker(), worker()];
      try { await Promise.all(tasks); }
      catch (error) { controller.abort(); await Promise.allSettled(tasks); throw error; }
    };
    // No remaining group competes with the current viewpoint's final piece.
    await stage(viewpoint);
    await stage(paths.filter((path) => !view.has(path)));
  } finally { clearInterval(timer); signal.removeEventListener("abort", abort); }
}

/** Snapshot the view, preserving near-playhead order within each stage. */
export function downloadRun(
  fetcher: Fetcher, shape: FillShape, aim: Aim, wanted: Uint8Array | null,
  network: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>,
  signal: AbortSignal, progress: (value: DownloadProgress) => void,
): Promise<void> {
  const groups = Array.from({ length: shape.groups }, (_, at) => at);
  const visible = groups.filter((group) => !wanted || wanted[group]);
  const first = fillOrder(shape, aim, visible);
  const all = fillOrder(shape, aim, [...visible, ...groups.filter((group) => wanted && !wanted[group])]);
  return downloadPieces(fetcher, all, network, signal, progress, first);
}
