export const PLAYBACK_MODES = ["once", "loop", "ping-pong"] as const;

export type PlaybackMode = (typeof PLAYBACK_MODES)[number];
export type PlaybackDirection = 1 | -1;

export interface PlaybackAdvance {
  index: number;
  direction: PlaybackDirection;
  playing: boolean;
}

/** Where playback starts from when the play button is pressed. */
export function startPlayback(
  index: number,
  direction: PlaybackDirection,
  mode: PlaybackMode,
  count: number,
): PlaybackAdvance {
  const last = Math.max(0, count - 1);
  if (count <= 1) return { index: 0, direction: 1, playing: false };
  if (mode === "once" && index >= last) return { index: 0, direction: 1, playing: true };
  if (mode === "ping-pong") {
    if (index >= last) return { index: last, direction: -1, playing: true };
    if (index <= 0) return { index: 0, direction: 1, playing: true };
  }
  return { index, direction, playing: true };
}

/**
 * Advance without inventing a frame at either end of the sequence.
 *
 * `once` lands on the last frame and stops. `loop` wraps. `ping-pong` walks a
 * reflected period, so even a skipped tick crosses either end in the right
 * direction rather than repeating it or stepping outside the data.
 */
export function advancePlayback(
  index: number,
  direction: PlaybackDirection,
  mode: PlaybackMode,
  count: number,
  steps: number,
): PlaybackAdvance {
  const last = Math.max(0, count - 1);
  const distance = Math.max(0, Math.trunc(steps));
  if (count <= 1) return { index: 0, direction: 1, playing: false };
  if (!distance) return { index, direction, playing: true };

  if (mode === "once") {
    const next = index + distance;
    return next >= last
      ? { index: last, direction: 1, playing: false }
      : { index: next, direction: 1, playing: true };
  }

  if (mode === "loop") {
    return { index: (index + distance) % count, direction: 1, playing: true };
  }

  const period = last * 2;
  const phase = direction > 0 ? index : period - index;
  const next = (phase + distance) % period;
  return {
    index: next <= last ? next : period - next,
    direction: next < last ? 1 : -1,
    playing: true,
  };
}

/** The adjacent frame continuous playback is currently travelling toward. */
export function nextPlaybackFrame(
  index: number,
  direction: PlaybackDirection,
  mode: PlaybackMode,
  count: number,
): number | null {
  const last = Math.max(0, count - 1);
  if (count <= 1) return null;
  if (mode === "once") return index < last ? index + 1 : null;
  if (mode === "loop") return index < last ? index + 1 : 0;
  if (direction > 0) return index < last ? index + 1 : last - 1;
  return index > 0 ? index - 1 : 1;
}

export const DEFAULT_MODE: PlaybackMode = "loop";
