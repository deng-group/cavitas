/** Opening costs, attached weakly so diagnostics never keep a closed scene alive. */
const timings = new WeakMap<object, Record<string, number>>();

export function openingTimes(document: object): Record<string, number> {
  let held = timings.get(document);
  if (!held) timings.set(document, held = {});
  return held;
}

export function timeOpening<T>(document: object, stage: string, run: () => T): T {
  const began = performance.now();
  try { return run(); }
  finally { openingTimes(document)[stage] = performance.now() - began; }
}
