import {
  advancePlayback,
  nextPlaybackFrame,
  type PlaybackDirection,
  type PlaybackMode,
} from "../state/playback-mode";
import { ease } from "../viewer/blend";

/**
 * A split page's playhead as a function of time, which every document reads
 * for itself.
 *
 * The page sets the clock when it starts, stops, or changes rate, and says so
 * once; each pane then reads where the playhead stands on its own animation
 * frame. Nothing about the motion rides on when a message arrives, so a pane
 * behind a notebook's sandbox, where every message is posted, draws each of its
 * frames from the time it is painted exactly as a pane that is called directly.
 */
export interface Clock {
  /** When it was set, in epoch milliseconds, which every document on the machine shares. */
  since: number;
  /** Where the playhead stood then: a frame, how far past it, and which way it was going. */
  index: number;
  phase: number;
  direction: PlaybackDirection;
  mode: PlaybackMode;
  count: number;
  fps: number;
  /** How many frames past `index` the clock stands once it has moved that far: the frames beyond have not arrived. */
  limit?: number;
}

export interface Reading {
  index: number;
  direction: PlaybackDirection;
  /** False once a sequence played once has reached its end. */
  playing: boolean;
  next: number | null;
  phase: number;
}

/** This document's time on the clock's scale; `performance.now()` alone differs by document. */
export function clockTime(timestamp = performance.now()): number {
  return performance.timeOrigin + timestamp;
}

export function readClock(clock: Clock, time: number): Reading {
  const along = Math.min(clock.limit ?? Infinity, clock.phase + (Math.max(0, time - clock.since) * clock.fps) / 1000);
  const steps = Math.floor(along);
  const reached = advancePlayback(clock.index, clock.direction, clock.mode, clock.count, steps);
  if (!reached.playing) return { ...reached, next: null, phase: 0 };
  return {
    ...reached,
    next: nextPlaybackFrame(reached.index, reached.direction, clock.mode, clock.count),
    phase: along - steps,
  };
}

/**
 * Where the page's playhead is as a function of time, whatever is moving it.
 *
 * Playing, it is the clock. A step taken by hand, or a hand letting go of the
 * rail part way between two frames, walks from where it stood to where it is
 * going along the viewer's own ease, in the time a transition takes. Under a
 * hand on the rail it stands wherever the hand is, which is between two frames
 * as often as on one. All three cross to a pane, or to another window, as one
 * value read on the reader's own animation frames, so every pane draws the same
 * instant and none of them runs a motion of its own.
 */
export type Motion =
  | { kind: "play"; clock: Clock }
  | { kind: "ease"; from: number; to: number; since: number; duration: number }
  | { kind: "still"; at: number };

export interface Place {
  /** The playhead, in the page's frames, and a fraction of the way to the next. */
  at: number;
  /** The clock's reading while it plays, which a pane steps by rather than by `at`. */
  play: Reading | null;
  /** Nothing about it will change until another motion is set. */
  settled: boolean;
}

export function readMotion(motion: Motion, time: number): Place {
  if (motion.kind === "still") return { at: motion.at, play: null, settled: true };
  if (motion.kind === "ease") {
    const progress = Math.min(1, Math.max(0, time - motion.since) / Math.max(1, motion.duration));
    const at = progress >= 1 ? motion.to : motion.from + (motion.to - motion.from) * ease(progress);
    return { at, play: null, settled: progress >= 1 };
  }
  const play = readClock(motion.clock, time);
  const at = play.next !== null && play.next > play.index ? play.index + play.phase * (play.next - play.index) : play.index;
  return { at, play, settled: !play.playing };
}
