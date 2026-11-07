import { onDispose, type Runtime } from "./runtime";

interface Gate { ready: Promise<void>; release(): void; cancelled: boolean }
const gates = new WeakMap<Runtime, Gate>();
export const openingFillHeld = (runtime: Runtime): boolean => gates.has(runtime);

/** Only Workspace openings install this gate; ordinary viewer streams keep their existing startup. */
export function holdOpeningFill(runtime: Runtime): void {
  let release = () => {};
  const ready = new Promise<void>(resolve => { release = resolve; });
  const gate: Gate = { ready, release, cancelled: false };
  gates.set(runtime, gate);
  onDispose(runtime, () => { gate.cancelled = true; gates.delete(runtime); release(); });
}

export function releaseOpeningFill(runtime: Runtime): void {
  const gate = gates.get(runtime);
  gates.delete(runtime);
  gate?.release();
}

export function startOpeningFill(runtime: Runtime, start: () => void): void {
  const gate = gates.get(runtime);
  if (!gate) { start(); return; }
  void gate.ready.then(() => { if (!gate.cancelled) start(); });
}
