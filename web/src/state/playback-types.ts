import type { Waiting } from "./layer-wait";
import type { PlaybackMode, PlaybackDirection } from "./playback-mode";

/**
 * What happens at the end of the frames, when the scene does not say.
 *
 * A loop, because the frames people watch are read rather than watched out: a
 * band is stepped back and forth to compare two images of it, and a sequence
 * that halted on its last frame read as a sequence that had broken. There is no
 * control for this — the other modes are reached by naming `mode=` in Python,
 * where a figure is written down.
 */

export interface PlaybackState {
  index: number;
  playing: boolean;
  /** What happens at the ends; a loop unless the scene named another. */
  mode: PlaybackMode;
  /** Which adjacent frame a reverse loop is currently travelling toward. */
  direction: PlaybackDirection;
  /** A pointer or keyboard is holding the frame dragger, so the clock waits. */
  seeking: boolean;
  /** The rate asked for. What was achieved is reported separately. */
  fps: number;
  /**
   * The rate actually drawn, measured over the last second of playback.
   *
   * Reported rather than assumed, and reported beside the request rather than
   * instead of it, because the honest answer to "can this play at 30?" is a
   * measurement. See `viewer/playback.ts` for why frames are dropped rather
   * than the wall clock stretched.
   */
  achieved: number;
  /**
   * Whether the picture last drawn is a fetched frame's preview: some group it
   * draws has not arrived, so it stands where the time pyramid's tile means put
   * it (`FrameStream.exact`). The effects list says so; a picture waits it out.
   */
  preview: boolean;
  /**
   * Whether the clock is holding a played fetched sequence on its frame until
   * the frames ahead arrive (`playback-buffer.ts`). The effects list says so.
   */
  buffering: boolean;
  /**
   * Whether every frame it holds for is kept in the browser's store, so the wait is a read from the disk: the pose
   * holds and no spinner shows (`spec/rendering/frame-cache.md`).
   */
  fromStore: boolean;
  /** Move the playhead to an exact frame without changing the play state. */
  setIndex(index: number): void;
  /** Move the playhead on, but never onto a fetched frame that has not arrived. Returns the steps taken. */
  advance(steps: number): number;
  /** The frame the playhead is travelling toward; none while it waits. */
  nextFrame(): number | null;
  /** Whether the playhead waits for its frames now: says so in `buffering` and in the probe when that changes. */
  waits(): boolean;
  /** What it waits for, decided elsewhere (a split's page, for every pane together), said again for as long as it waits. */
  hold(waiting: Waiting): void;
  setFps(fps: number): void;
  setSeeking(seeking: boolean): void;
  setPlaying(playing: boolean): void;
  toggle(): void;
  report(achieved: number): void;
}