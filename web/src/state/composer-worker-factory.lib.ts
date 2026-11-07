export function makeComposerWorker(): Worker {
  return new Worker(new URL("./stream-composer.worker.ts", import.meta.url), { type: "module" });
}
