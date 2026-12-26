/** What a feature's own code costs its viewer: named once a way, where it holds the page or draws a layer anew frame after frame. */

/** Milliseconds of one second a listener, or the function a layer follows, may hold the page over several calls. */
const HELD = 250;
/** Times one layer may be set in a second. */
const SETS = 20;

export function paceOf(slow: (sentence: string) => void) {
  const spans = new Map<string, { since: number; calls: number; sum: number }>(), said = new Set<string>();
  const add = (what: string, amount: number, now: number, sentence: (span: { calls: number; sum: number }) => string | null) => {
    if (said.has(what)) return;
    let span = spans.get(what);
    if (!span || now - span.since > 1000) spans.set(what, (span = { since: now, calls: 0, sum: 0 }));
    span.calls += 1;
    span.sum += amount;
    const told = sentence(span);
    if (!told) return;
    said.add(what);
    slow(told);
  };
  return {
    /** Do `work`, the part of a feature called `what`. */
    timed<T>(what: string, work: () => T): T {
      const began = performance.now();
      try {
        return work();
      } finally {
        const spent = performance.now() - began;
        add(what, spent, began, ({ calls, sum }) => calls > 1 && sum >= HELD ? `${what} held the page for ${Math.round(sum)} ms of a second` : null);
      }
    },
    /** `layer` is set, and all of it sent to the graphics card. */
    set(layer: string): void {
      add(`layer ${layer}`, 1, performance.now(), ({ calls }) => calls >= SETS ? `its layer ${layer} was set ${calls} times within a second, all of it sent each time: give every frame at once, or a function of the frame` : null);
    },
  };
}
