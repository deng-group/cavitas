/** The neighbours of a frame's atoms, looked for by a worker the page starts at the first question and ends once none has come for a while. */
import { neighboursWithin, type Neighbours } from "../lib/neighbours";
import { makeNeighboursWorker } from "./neighbours-worker-factory";
import type { NeighbourAnswer, NeighbourQuestion } from "./neighbours.worker";

const IDLE_MS = 10_000;

interface Waiting { resolve(found: Neighbours): void; reject(error: unknown): void }
let worker: Worker | null = null;
/** A page whose rules allow no worker looks for them itself. */
let refused = typeof Worker === "undefined";
let asked = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
const waiting = new Map<number, Waiting & { here(): void }>();

function end(): void {
  worker?.terminate();
  worker = null;
}

function started(): Worker | null {
  if (worker || refused) return worker;
  try {
    worker = makeNeighboursWorker();
  } catch {
    refused = true;
    return null;
  }
  worker.onmessage = ({ data }: MessageEvent<NeighbourAnswer>) => {
    const one = waiting.get(data.id);
    waiting.delete(data.id);
    if ("found" in data) one?.resolve(data.found);
    else one?.reject(new Error(`cavitas: the neighbours were not found: ${data.failed}`));
    if (!waiting.size) idle = setTimeout(end, IDLE_MS);
  };
  worker.onerror = (event) => {
    event.preventDefault();
    refused = true;
    end();
    for (const { here } of [...waiting.values()]) here();
    waiting.clear();
  };
  return worker;
}

/** Every atom's neighbours, or those of `centres`, at most `distance` Å away. */
export function findNeighbours(positions: Float32Array, cell: number[][], distance: number, centres: ArrayLike<number> | undefined, signal: AbortSignal): Promise<Neighbours> {
  signal.throwIfAborted();
  const off = started();
  clearTimeout(idle);
  if (!off) return Promise.resolve(neighboursWithin(positions, cell, distance, centres));
  const id = ++asked;
  return new Promise((resolve, reject) => {
    const here = () => {
      try { resolve(neighboursWithin(positions, cell, distance, centres)); } catch (error) { reject(error); }
    };
    waiting.set(id, { resolve, reject, here });
    signal.addEventListener("abort", () => { if (waiting.delete(id)) reject(signal.reason); }, { once: true });
    off.postMessage({ id, positions, cell, distance, centres } satisfies NeighbourQuestion);
  });
}
