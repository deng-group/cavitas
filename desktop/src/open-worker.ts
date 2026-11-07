import type { SceneDocument } from "@cavitas/studio";
import { adoptPreparedScene, type PreparedScene } from "../../web/src/viewer/gl/prepared-scene";
import { openingTimes } from "../../web/src/lib/open-timing";

interface Prepared {
  scene: SceneDocument;
  prepared: PreparedScene;
  ms: Record<string, number>;
  build: Record<string, number>;
}
const makeWorker = () => new Worker(new URL("./open.worker.ts", import.meta.url), { type: "module" });
// Parse the opening code beside the viewer's launch warm-up. Completed/cancelled jobs are terminated, so their
// large heaps never stand idle beside a finished picture; only a fresh, small worker waits for the next file.
let standby: Worker | undefined = makeWorker();

/** One cancellable opening job. Terminating it cancels its fetches, decode and scene preparation together. */
export function openBesidePage(base: string, title: string, signal?: AbortSignal, progress?: (stage: string) => void): Promise<Prepared> {
  const began = performance.now();
  signal?.throwIfAborted();
  const worker = standby ?? makeWorker();
  standby = undefined;
  return new Promise((resolve, reject) => {
    const done = () => {
      signal?.removeEventListener("abort", abort); worker.terminate();
      standby ??= makeWorker();
    };
    const abort = () => { done(); reject(signal?.reason); };
    signal?.addEventListener("abort", abort, { once: true });
    worker.onerror = (event) => { done(); reject(new Error(`cavitas: opening worker: ${event.message}`)); };
    worker.onmessage = ({ data }: MessageEvent<Prepared & { error?: string; stage?: string }>) => {
      if (data.stage) { progress?.(data.stage); return; }
      done();
      if (data.error) return reject(new Error(data.error));
      adoptPreparedScene(data.scene, data.prepared);
      Object.assign(openingTimes(data.scene), data.build);
      data.ms.worker_roundtrip = performance.now() - began;
      resolve(data);
    };
    worker.postMessage({ base, title });
  });
}
