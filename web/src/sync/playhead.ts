import { usePlayback } from "../state/playback";
import { beginSeek, endSeek, seekTo } from "../state/seek";
import { setFrame } from "../state/frame-list";
import { windowRuntime, type Runtime } from "../state/runtime";

/** The one owner through which a rail, plot or driver moves its scene. */
export interface PlayheadOwner {
  hold(): void;
  to(position: number): void;
  release(): void;
  step(frame: number): void;
  play?(playing: boolean): void;
}

const owners = new WeakMap<Runtime, PlayheadOwner>();
const own = new WeakMap<Runtime, PlayheadOwner>();
function ownFor(runtime: Runtime): PlayheadOwner {
  let owner = own.get(runtime);
  if (!owner) {
    owner = {
      hold: () => beginSeek(runtime),
      to: (position) => seekTo(position, runtime),
      release: () => endSeek(runtime),
      step: (frame) => setFrame(frame, runtime),
      play: (playing) => usePlayback.of(runtime).getState().setPlaying(playing),
    };
    own.set(runtime, owner);
  }
  return owner;
}

/** The HTML shell may hand its page's playhead to the split owner. */
export function ownPlayhead(next: PlayheadOwner | null): void {
  const runtime = windowRuntime();
  if (next) owners.set(runtime, next);
  else owners.delete(runtime);
}

/** HTML shell convenience; never used by a library mount or pane widget. */
export const playhead: PlayheadOwner = {
  hold: () => playheadOf(windowRuntime()).hold(),
  to: (position) => playheadOf(windowRuntime()).to(position),
  release: () => playheadOf(windowRuntime()).release(),
  step: (frame) => playheadOf(windowRuntime()).step(frame),
};

export function handPlayhead(pane: Runtime, owner: PlayheadOwner): void {
  owners.set(pane, owner);
}

export function playheadOf(scene: Runtime): PlayheadOwner {
  return owners.get(scene) ?? ownFor(scene);
}

/** Playback actions use the same owner as seeks, including inside a split pane. */
export function setPlayingOf(scene: Runtime, playing: boolean): void {
  const owner = playheadOf(scene);
  if (owner.play) owner.play(playing);
  else usePlayback.of(scene).getState().setPlaying(playing);
}
