export function makeNeighboursWorker(): Worker {
  return new Worker(new URL("./neighbours.worker.ts", import.meta.url), { type: "module" });
}
