/**
 * The clock a pane runs on: the shell's, fed one animation frame at a time.
 *
 * The viewport draws a played sequence from whatever calls it with a phase. On
 * its own page that is `driveFrames`; inside a split it is the shell, so every
 * pane lands on the same frame at the same moment however many frames it has.
 */
import { onlyRuntime, paneSlot, type Runtime } from "../state/runtime";

type Between = (phase: number, next: number | null) => void;

const followers = paneSlot(() => ({ follower: null as Between | null }));

export function followClock(between: Between, runtime: Runtime = onlyRuntime()): () => void {
  const slot = followers(runtime);
  slot.follower = between;
  return () => {
    if (slot.follower === between) slot.follower = null;
  };
}

export function feedClock(phase: number, next: number | null, runtime: Runtime = onlyRuntime()): void {
  followers(runtime).follower?.(phase, next);
}
