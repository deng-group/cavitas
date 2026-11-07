/**
 * When a played fetched sequence waits for its frames, as a video waits for
 * its buffer: the playhead moves on from a frame only once every frame the
 * picture will read on the way to the next has arrived, and once held it
 * moves on again only when a stretch ahead has.
 */
import type { FrameStream } from "./stream-types";

/** Seconds of frames ahead that must have arrived before a held playhead moves on. */
const RESUME_SECONDS = 1;

const exactOrOutside = (stream: FrameStream, frame: number) => frame < 0 || frame >= stream.count || stream.exact(frame);

/**
 * Whether the picture may leave `index` for `next`: both have arrived, and so
 * have the frames either side that the curve between two neighbours reads.
 */
export function mayMove(stream: FrameStream, index: number, next: number | null): boolean {
  if (next === null) return exactOrOutside(stream, index);
  const way = Math.sign(next - index);
  const frames = Math.abs(next - index) === 1 ? [index - way, index, next, next + way] : [index, next];
  return frames.every((frame) => exactOrOutside(stream, frame));
}

/**
 * Whether a held playhead may move on: every frame from the one behind it to
 * a second ahead at `fps` has arrived, or to the end of the chunk the next
 * frame lies in where that is fewer frames, so a slow link plays each chunk as
 * it arrives rather than waiting for a second of them.
 */
export function mayResume(stream: FrameStream, index: number, way: number, fps: number): boolean {
  const next = Math.floor((index + way) / stream.span);
  const chunkEnd = way > 0 ? (next + 1) * stream.span - 1 : next * stream.span;
  const ahead = Math.min(Math.ceil(fps * RESUME_SECONDS), Math.max(1, Math.abs(chunkEnd - index)));
  for (let step = -1; step <= ahead; step += 1) if (!exactOrOutside(stream, index + step * way)) return false;
  return true;
}

/**
 * Whether every frame a held playhead at `index` waits for is kept in the browser's store, so it is a read from
 * the disk rather than the kernel: the wait holds the pose and shows no spinner.
 */
export function waitsOnStore(stream: FrameStream, index: number, way: number, fps: number): boolean {
  const ahead = Math.max(2, Math.ceil(fps * RESUME_SECONDS));
  let missing = false;
  for (let step = -1; step <= ahead; step += 1) {
    const frame = index + step * way;
    if (exactOrOutside(stream, frame)) continue;
    if (!stream.stored(frame)) return false;
    missing = true;
  }
  // Nothing missing here: the wait is another pane's, and shows as that pane's does.
  return missing;
}

/**
 * Of what a held playhead at `index` waits for before it moves on, the share that has arrived, counted by sites:
 * the frames `mayMove` reads on the way to the next and those `mayResume` asks for, so it reaches 1 as play goes on.
 */
export function waitProgress(stream: FrameStream, index: number, way: number, fps: number): number {
  const next = Math.floor((index + way) / stream.span);
  const chunkEnd = way > 0 ? (next + 1) * stream.span - 1 : next * stream.span;
  const ahead = Math.max(2, Math.min(Math.ceil(fps * RESUME_SECONDS), Math.max(1, Math.abs(chunkEnd - index))));
  return stream.arrivedShare(Array.from({ length: ahead + 2 }, (_, step) => index + (step - 1) * way));
}

/** Whether a playhead at `index` heading to `next` waits: it cannot move on, or, already held, cannot resume. */
export function waitsFor(stream: FrameStream, index: number, next: number | null, way: number, fps: number, held: boolean): boolean {
  return !mayMove(stream, index, next) || (held && !mayResume(stream, index, way, fps));
}
