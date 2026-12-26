import type { Viewer } from "./gl/viewer";
import type { PlaybackScene } from "./playback";

/**
 * Which data frames the picture on screen is made of, and how much of each: what the playback driver says of its four position textures (`PlaybackScene.bound`, `solved`, `curve`), kept so that what rides on the atoms is placed from the same frames by the same weights.
 */
export class FramePose {
  private readonly slots: ({ frames: number[]; weights: number[] } | null)[] = [null, null, null, null];
  private readonly weights = [0, 0, 0, 0];
  /** Counts the writes, so a frame written again (more of it arrived) is a new pose. */
  revision = 0;

  bound(slot: number, frame: number): void {
    this.slots[slot] = { frames: [frame], weights: [1] };
    this.revision += 1;
  }

  solved(slot: number, frames: readonly number[], weights: ArrayLike<number>): void {
    this.slots[slot] = { frames: [...frames], weights: Array.from(weights) };
    this.revision += 1;
  }

  weigh(weights: ArrayLike<number> | null): void {
    for (let slot = 0; slot < 4; slot += 1) this.weights[slot] = weights?.[slot] ?? 0;
  }

  /** Each frame drawn and its weight; empty before anything was. */
  drawn(): Map<number, number> {
    const drawn = new Map<number, number>();
    this.slots.forEach((held, slot) => held?.frames.forEach((frame, at) => {
      const weight = this.weights[slot] * held.weights[at];
      if (weight) drawn.set(frame, (drawn.get(frame) ?? 0) + weight);
    }));
    return drawn;
  }

  /** Say every texture's frame again, to something made after they were written. */
  replay(to: Required<Pick<PlaybackScene, "bound" | "solved">>): void {
    this.slots.forEach((held, slot) => {
      if (!held) return;
      if (held.frames.length === 1) to.bound(slot as 0 | 1 | 2 | 3, held.frames[0]);
      else to.solved(slot, held.frames, held.weights);
    });
  }
}

const poses = new WeakMap<Viewer, FramePose>();

export function poseOf(viewer: Viewer): FramePose {
  let pose = poses.get(viewer);
  if (!pose) poses.set(viewer, (pose = new FramePose()));
  return pose;
}
