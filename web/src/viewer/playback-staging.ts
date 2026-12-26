import type { Positions } from "./gl/positions";
import type { FrameStream } from "../state/stream-types";
import { recordSwap } from "../lib/probe";

/**
 * The frame of a sequence composed off the page's thread that is being sent to the card a slice a present
 * (`Positions.stage`, `trickle`), ahead of the step that needs it, and swapped into a slot once all of it is there.
 * One slice, or one whole frame, is the upload work a present may have (`worked`); a swap uploads nothing.
 */
export interface Staging {
  /** Whether `frame`, as it stands, is staged whole and may be swapped in. */
  whole(frame: number): boolean;
  /**
   * Send the rest of `frame` at once, where it is the one being sent: a run stopped part way through its slices has
   * nobody to send the others, and the stream lends a frame once. False where it is not, or this present has worked.
   */
  finish(frame: number): boolean;
  /**
   * One slice toward the first of `frames` no texture holds: the frame being sent if it is among them, else the
   * first composed; `presents` are the presents left before it is needed, counting this one.
   */
  trickle(frames: readonly number[], presents?: number): void;
  /** Swap the staged frame into `slot`; the buffer let go is the stream's again. */
  swapIn(slot: number): void;
  /** Whether this present has had its upload work, and say that it has. */
  worked(): boolean;
  work(): void;
}

export function stagingFor(
  positions: Positions,
  stream: FrameStream,
  held: (frame: number) => number,
  slotOf: (frame: number) => number,
  presentTime: () => number,
): Staging {
  let key = -1;
  let frame = -1;
  let slices = 0;
  let whole = false;
  let workedAt = -1;
  return {
    whole: (frame) => whole && key === held(frame),
    finish(frame) {
      if (key !== held(frame) || (!whole && workedAt === presentTime())) return false;
      while (!whole) {
        workedAt = presentTime();
        slices += 1;
        whole = positions.trickle();
      }
      return true;
    },
    trickle(frames, presents = 1) {
      if (workedAt === presentTime()) return;
      const wanted = frames.filter((frame) => slotOf(frame) < 0 && stream.exact(frame));
      if (!wanted.some((frame) => held(frame) === key)) {
        const next = wanted.find((frame) => stream.ready(frame));
        const taken = next === undefined ? null : stream.take(next);
        if (!taken) return;
        const letGo = positions.stage(taken.data, taken.boxes);
        if (letGo) stream.recycle(letGo);
        key = held(next!);
        frame = next!;
        slices = 0;
        whole = false;
      }
      if (whole) return;
      workedAt = presentTime();
      slices += 1;
      whole = positions.trickle(presents);
    },
    swapIn(slot) {
      recordSwap(frame, slices);
      const letGo = positions.swapIn(slot);
      if (letGo) stream.recycle(letGo);
      key = -1;
      whole = false;
    },
    worked: () => workedAt === presentTime(),
    work: () => void (workedAt = presentTime()),
  };
}
