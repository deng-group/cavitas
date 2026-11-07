import { recordMissed, recordPresent, recordShown, recordTick } from "../lib/probe";
import { addPhase, timed } from "../lib/present-profile";

/**
 * What the clock asks of a fetched sequence's frames, which are composed apart from the drawing
 * (`state/stream-composer.ts`): whether the picture of the gap the playhead is in can be drawn now, and, with
 * `stepping`, whether the next gap's can, at one upload (`Playback.prepared`). `presents` is how many presents,
 * this one included, are left before the next step at the cadence measured: what a frame the next gap needs has
 * to reach the card in.
 */
export interface Composing {
  ready(stepping: boolean, presents?: number): boolean;
}

/** How many recent presents the cadence is the median of. */
const CADENCE_PRESENTS = 9;

/**
 * The playhead, advanced by the wall clock rather than by a frame counter.
 *
 * It drops frames instead of slowing down, so a hundred frames at ten a second
 * take ten seconds whatever the machine — which is the convention NGL, VMD and
 * PyMOL all use. The one thing it waits for is a fetched sequence's frames
 * (`waiting`, `state/playback-buffer.ts`): while it waits it stands on its
 * frame, owes no time and counts no rate, so it moves on from where it stood
 * at the rate asked, as a video does once its buffer has filled. `advance`
 * returns the steps it took, which may be fewer than asked where the frames
 * past them have not arrived.
 *
 * A fetched sequence (`composing`) moves on at most one data frame a present, and only onto a gap whose frames
 * are composed. Where the next frame is not composed yet, the playhead stands at the end of its gap, the pose
 * the frames on the card give, keeping that phase and owing no more time; once it is, it moves on from there at
 * the rate asked. It never jumps back and never skips a whole curve's frames at once: a present that came late
 * brought four new frames, each composed on the page's thread, and the playhead skipped further at the next.
 * That is not a wait for the kernel, so no spinner says so.
 */
export function driveFrames(
  advance: (steps: number) => number | void,
  rate: () => number,
  report: (achieved: number) => void,
  between?: (phase: number) => void,
  waiting?: () => boolean,
  composing?: Composing,
): () => void {
  let handle = 0;
  let last = performance.now();
  let owed = 0;
  let drawn = 0;
  let counted = last;
  const recent: number[] = [];
  /** Whether the step due now has already been held for a frame not on the card: one miss, however long it holds. */
  let missing = false;
  const cadence = (): number => {
    const sorted = [...recent].sort((a, b) => a - b);
    return Math.max(1, sorted[sorted.length >> 1] ?? 1000 / 60);
  };

  const tick = (now: number) => {
    const began = performance.now();
    try {
      step(now);
    } finally {
      addPhase("tick", performance.now() - began);
    }
  };
  const step = (now: number) => {
    handle = window.requestAnimationFrame(tick);
    const interval = 1000 / Math.max(0.001, rate());
    const elapsed = now - last;
    last = now;
    recordPresent();
    if (elapsed > 0 && elapsed < 1000) {
      recent.push(elapsed);
      if (recent.length > CADENCE_PRESENTS) recent.shift();
    }
    if (waiting?.()) {
      drawn = 0;
      counted = now;
      // Standing on a frame, the wait draws it. Part of the way through a step, it keeps that pose on screen and
      // the time owed to it, so the motion goes on from there once the frames arrive: neither back to the frame
      // nor on to where the wall clock would have put it.
      if (owed > 0) recordShown("held", -1, -1, Math.min(1, owed / interval));
      else timed("between", () => between?.(0));
      return;
    }
    // The presents left before the next step, this one included, at a cadence a tenth slower than measured.
    const presents = 1 + Math.max(0, Math.ceil((interval - owed - elapsed) / (1.1 * cadence())));
    if (composing && !timed("ready", () => composing.ready(false, presents))) {
      // The frames the gap under the playhead reads are still being composed (a play begun, a frame that changed
      // as its pieces arrived): the picture on screen stays, and no time is owed for it.
      recordShown("held", -1, -1, Math.min(1, owed / interval));
      return;
    }
    owed += elapsed;
    let steps = Math.floor(owed / interval);
    // Between two frame boundaries the sequence is drawn part of the way from
    // one to the next, at a constant rate. It fills the interval rather than
    // taking a duration of its own: at twelve frames a second there are
    // eighty-three milliseconds to cross and no choice about how long to take.
    if (steps <= 0) {
      timed("between", () => between?.(Math.min(1, owed / interval)));
      return;
    }
    if (composing) {
      if (!timed("ready", () => composing.ready(true))) {
        if (!missing) recordMissed();
        missing = true;
        owed = interval;
        timed("between", () => between?.(1));
        return;
      }
      missing = false;
      steps = 1;
      owed = Math.min(owed - interval, interval);
    } else owed -= steps * interval;
    // Ordinary missed intervals are dropped rather than allowed to slow the
    // sequence: land on the frame the wall clock reached in one store update.
    // A genuinely suspended RAF is different. A tab returning after seconds
    // should resume one step on, not jump through minutes of unseen data.
    const asked = elapsed >= 1000 ? 1 : steps;
    const taken = timed("advance", () => advance(asked));
    recordTick(typeof taken === "number" ? taken : asked, 1000 / interval);
    if (waiting?.()) owed = 0;
    // A boundary tick is still an animation tick. Write its residual position
    // after advancing so the rail has one clock sample on every RAF, including
    // at rates near the display refresh where every tick crosses a frame. If
    // this only ran in the `steps <= 0` branch, a 60 fps rail could stand still
    // while its frames changed underneath it.
    timed("between", () => between?.(Math.min(1, owed / interval)));
    drawn += 1;
    if (now - counted >= 1000) {
      report((drawn * 1000) / (now - counted));
      drawn = 0;
      counted = now;
    }
  };

  handle = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(handle);
}
