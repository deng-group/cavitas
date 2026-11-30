export function makePieceFetchWorker(): Worker {
  return new Worker(new URL("./piece-fetch.worker.ts", import.meta.url), { type: "module" });
}
