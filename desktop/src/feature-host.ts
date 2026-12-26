import { readComputeAnswer, type ComputeRequest, type ComputeResult, type RunChanges } from "cavitas";
import { invoke, tauri } from "./bridge";

/** A feature's Python in the app: a process the app's Rust keeps, which writes the coordinates and carries the messages (`rust/cavitas-desktop/src/feature_host`). */

interface Frames extends RunChanges {
  /** Both included. */
  first: number;
  last: number;
  /** Every site in the image and the cell the file gives it. */
  asRead?: boolean;
}
interface Asked {
  viewer: string;
  snapshot: number;
  feature: string;
  command: string;
  parameters: object;
  frames: Frames;
}

const told = new Map<string, (done: number, total: number) => void>();
void tauri.event.listen<{ work: string; done: number; total: number }>("feature-progress", ({ payload }) => told.get(payload.work)?.(payload.done, payload.total));

async function ask(id: string, asked: Asked, progress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<ComputeResult> {
  signal?.throwIfAborted();
  const work = crypto.randomUUID();
  const cancel = () => void invoke("feature_cancel", { work });
  if (progress) told.set(work, progress);
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    return readComputeAnswer(await invoke<ArrayBuffer>("feature_compute", { id, request: { work, ...asked } }));
  } finally {
    told.delete(work);
    signal?.removeEventListener("abort", cancel);
  }
}

/** Each picture's name to the host, which tells the requests of two tabs on one file apart. */
const viewers = new WeakMap<object, string>();
const viewerOf = (run: object) => viewers.get(run) ?? (viewers.set(run, crypto.randomUUID()), viewers.get(run)!);

/** A command about a held run stands under a name of its own, so a newer request about the run on screen does not end it. */
export async function compute(id: string, { feature, command, parameters, first, last, run, snapshot, held, asRead, changes, progress, signal }: ComputeRequest): Promise<ComputeResult> {
  const viewer = held ? `${viewerOf(run)}/${feature}` : viewerOf(run);
  return ask(id, { viewer, snapshot, feature, command, parameters, frames: { first, last, asRead, ...await changes() } }, progress, signal);
}
