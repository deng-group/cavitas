import { paneSlot } from "../state/runtime";
import { useScene } from "../state/store";
import { sceneFrames, usePlayback, type Frames } from "../state/playback";
import { cycleFor, passElapsedAt, stillLoop, type LoopDocument } from "../state/pass-loop";
import { motionWanted } from "./blend";
import { drivePasses, type PassClock } from "./drive-passes";
import { showPassFade } from "./pass-fade";
import type { ViewportContext } from "./viewport-context";

/** Where the loop stood when it was paused, on which frames and with the playhead on which frame. */
const paused = paneSlot(() => ({ held: null as (PassClock & { frames: Frames; index: number }) | null }));

/** The pass loop a scene's frames ask for and this page can play, or none: the plain loop plays instead. */
export function passLoopOf(ctx: ViewportContext): LoopDocument | null {
  const loop = useScene.of(ctx.runtime).getState().document.frames?.loop;
  const frames = sceneFrames(ctx.runtime);
  // A fetched run moves on only onto frames that have arrived, which a glide on the wall clock cannot wait for.
  if (!loop || !frames || frames.stream || frames.count < 2) return null;
  if (usePlayback.of(ctx.runtime).getState().mode !== "loop") return null;
  return loop;
}

/**
 * Play `loop` on this viewer until stopped (`viewer/drive-passes.ts`). Pressed again where it was paused, it goes on
 * from where it stood; pressed after the hand moved the playhead, it goes on from that frame. Stopped, the guests and
 * the cavity display are drawn whole, so a paused picture is the scene as set.
 */
export function playPasses(ctx: ViewportContext, loop: LoopDocument, between: (phase: number) => void): () => void {
  const runtime = ctx.runtime;
  const frames = sceneFrames(runtime)!;
  const plan = motionWanted() ? loop : stillLoop(loop);
  const playback = usePlayback.of(runtime);
  const { index, fps } = playback.getState();
  const held = paused(runtime).held;
  const same = held !== null && held.frames === frames;
  const start: PassClock = same && held.index === index
    ? { elapsed: held.elapsed, pass: held.pass }
    : { elapsed: passElapsedAt(plan, frames.count, fps, index), pass: same ? held.pass : 0 };
  let clock = start;
  const fade = (value: number) => {
    const viewer = ctx.viewerRef.current;
    if (showPassFade(runtime, viewer, ctx.sceneRef.current, ctx.cavityRef.current, value) && viewer) ctx.requestDraw(viewer);
  };
  const stop = drivePasses({
    loop: plan,
    count: frames.count,
    rate: () => playback.getState().fps,
    start,
    place: (frame) => playback.setState({ index: frame }),
    between,
    fade,
    cycle: (pass) => {
      const patch = cycleFor(plan, pass);
      if (patch) useScene.of(runtime).getState().patch(patch);
    },
    remember: (now) => {
      clock = now;
    },
    report: (achieved) => playback.getState().report(achieved),
  });
  return () => {
    stop();
    paused(runtime).held = { ...clock, frames, index: playback.getState().index };
    fade(1);
  };
}
