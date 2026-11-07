import { frameCount, frameIndex, setFrame } from "./frame-list";
import { dragRail, liveRail, publishPlayhead, travel } from "./playhead";
import { sceneFrames, usePlayback } from "./playback";
import { onlyRuntime, paneSlot, type Runtime } from "./runtime";
import { useScene } from "./store";
import { ease, motionWanted } from "../viewer/blend";
import { currentPlayback, drawBetween } from "../viewer/playback";

/**
 * A hand placing the playhead, whatever it is holding: the rail down the left
 * edge, or the curve on the properties plot.
 *
 * Positions are in frames and may fall between two. The list and the caption
 * follow the nearest frame while the picture is drawn at the exact in-between
 * under the hand, along the same curve the clock plays; letting go walks the
 * picture to the nearest frame. Nothing calls this but the playhead's owner
 * (`sync/playhead.ts`): a lone viewer's own, or a split page's shell, which
 * adds the page's motion for its panes.
 */
const hands = paneSlot(() => ({
  held: false,
  preview: null as { from: number; to: number; phase: number } | null,
  settleHandle: 0,
}));

/** Whether a hand holds the playhead now. */
export function seeking(runtime: Runtime = onlyRuntime()): boolean {
  const hand = hands(runtime);
  return hand.held;
}

export function beginSeek(runtime: Runtime = onlyRuntime()): void {
  const hand = hands(runtime);
  window.cancelAnimationFrame(hand.settleHandle);
  hand.held = true;
  // A hand on the playhead holds the clock: the head must not run out from
  // under the finger that is placing it, and letting go resumes from the
  // frame chosen rather than ending the play session.
  dragRail(true, runtime);
  liveRail(true, runtime);
  usePlayback.of(runtime).getState().setSeeking(true);
}

export function seekTo(position: number, runtime: Runtime = onlyRuntime()): void {
  const hand = hands(runtime);
  const frames = sceneFrames(runtime);
  const count = frameCount(runtime);
  if (!hand.held || count < 2) return;
  const at = Math.max(0, Math.min(count - 1, position));
  // Paint first. The nearest scene can be more expensive to swap, especially
  // when a selection member has to be fetched, but the control itself should
  // never wait for that work or be pulled back by its resulting render.
  travel(at / (count - 1), runtime);
  publishPlayhead(at, runtime);
  const wanted = Math.round(at);
  if (wanted !== frameIndex(runtime)) setFrame(wanted, runtime);

  // The same pair, the same phase and the same path the playback clock uses,
  // so a hand walks the sequence along the curve the clock would have drawn
  // rather than along a chain of chords.
  const playback = currentPlayback(runtime);
  hand.preview = null;
  if (!playback || !frames || frames.count < 2 ||
    useScene.of(runtime).getState().settings.transition !== "morph" || !motionWanted()) return;
  const from = Math.min(frames.count - 1, Math.floor(at));
  const to = Math.min(frames.count - 1, from + 1);
  const phase = to === from ? 0 : at - from;
  if (to === from) playback.draw(from);
  else if (!drawBetween(playback, from, to, phase, runtime)) playback.draw(wanted);
  else hand.preview = { from, to, phase };
}

export function endSeek(runtime: Runtime = onlyRuntime()): void {
  const hand = hands(runtime);
  if (!hand.held) return;
  hand.held = false;
  const playing = usePlayback.of(runtime).getState().playing;
  const left = hand.preview;
  hand.preview = null;
  window.cancelAnimationFrame(hand.settleHandle);
  // Put the transition back before settling a stopped rail. Playback keeps
  // the rail live and takes ownership again on its next animation frame.
  if (!playing) liveRail(false, runtime);
  usePlayback.of(runtime).getState().setSeeking(false);

  const count = frameCount(runtime);
  const target = frameIndex(runtime);
  if (count > 1) travel(target / (count - 1), runtime);
  const playback = currentPlayback(runtime);
  const canSettle = !playing && left && playback &&
    useScene.of(runtime).getState().settings.transition === "morph" && motionWanted();
  if (!canSettle) {
    // The frame effect stayed out while the hand owned the playhead. With no
    // in-between to settle, land the renderer before handing it back.
    playback?.draw(target);
    publishPlayhead(target, runtime);
    dragRail(false, runtime);
    return;
  }

  // Keep ownership until the endpoint animation is done. A pending React
  // render from the final pointer event must not start a second transition
  // from the snapped frame and overwrite this one.
  dragRail(true, runtime);
  const destination = target === left.from ? 0 : target === left.to ? 1 : null;
  if (destination === null) {
    playback.draw(target);
    publishPlayhead(target, runtime);
    dragRail(false, runtime);
    return;
  }
  // The hand let go part way along a gap, and the picture walks back to the
  // frame it chose along the path it came in on, in the panel's own
  // transition duration and ease -- the whole remaining distance whatever it
  // is, because a predictable step is worth more than a better-feeling one in
  // a tool whose output is a figure.
  const started = performance.now();
  const duration = Math.max(1, useScene.of(runtime).getState().settings.transitionDuration);
  const initial = left.phase;
  const settle = (now: number) => {
    const progress = Math.min(1, (now - started) / duration);
    const phase = initial + (destination - initial) * ease(progress);
    // Landing on the document's own frame rather than on the curve evaluated
    // at nought or one: it is the frame the markers, the clearance and an
    // export are all written against.
    if (progress >= 1 || !drawBetween(playback, left.from, left.to, phase, runtime)) {
      playback.draw(target);
      publishPlayhead(target, runtime);
      dragRail(false, runtime);
      return;
    }
    publishPlayhead(left.from + phase, runtime);
    hand.settleHandle = window.requestAnimationFrame(settle);
  };
  hand.settleHandle = window.requestAnimationFrame(settle);
}
