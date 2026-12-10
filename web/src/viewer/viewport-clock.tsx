import { useEffect } from "react";

import { useScene } from "../state/store";

import { recordShown } from "../lib/probe";
import { drawBetween, drawResting, driveFrames, type Playback } from "./playback";
import { ease, motionWanted } from "./blend";
import { sceneFrames, stepMorphs, usePlayback } from "../state/playback";
import { advancePlayback, nextPlaybackFrame } from "../state/playback-mode";

import { advanceFrames, playable, settleFrames, travelFrames } from "../state/frame-list";
import { followClock } from "../shell/follow";
import { passLoopOf, playPasses } from "./play-passes";
import { inLinkGroup } from "../link/in-group";
import { inPane } from "../shell/protocol";
import { publishPlayhead, railIsDragged } from "../state/playhead";

import { lightDirectionFor, lightFloorFor } from "./shading";
import { spinAbout } from "./pivot";

import { opaqueCenter } from "./gl/scene";

import type { ViewportContext } from "./viewport-context";

export function useViewportClock(ctx: ViewportContext) {

  // The frame on screen, when this page carries a sequence.
  //
  // It is driven from its own store, so a playing trajectory does not re-render
  // the panel thirty times a second, and it writes the atoms itself rather than
  // through `positions`: the frames *are* the coordinates here.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    const playback = ctx.playbackRef.current;
    if (!ctx.ready || !viewer || !playback) return;
    // While the clock runs, driveFrames owns the scene and writes the current
    // sub-frame directly. A React effect that lands the integer index here can
    // paint the snapped frame over that newer sub-frame at every boundary,
    // which is the visible forward/backward jump at high FPS.
    if (usePlayback.of(ctx.runtime).getState().playing) return;
    const from = ctx.cameFromRef.current;
    ctx.cameFromRef.current = ctx.playIndex;

    const land = () => {
      drawResting(playback, ctx.playIndex, ctx.runtime);
      publishPlayhead(ctx.playIndex, ctx.runtime);
      usePlayback.of(ctx.runtime).getState().report(usePlayback.of(ctx.runtime).getState().achieved);
    };

    // A rail drag writes the exact in-between phase directly to the renderer.
    // Letting this index effect land or start its own tween would overwrite the
    // preview with the nearest frame on every pointer move.
    if (railIsDragged(ctx.runtime)) return;

    // A pane of a split page is walked by the page, every pane together and
    // along the page's own ease, and the pane has already drawn where that walk
    // stands. A tween of its own from here would start at the frame it left and
    // pull the picture back there. It lands on the store's frame rather than on
    // this render's, which a hand moving fast has already passed.
    if (inPane(ctx.runtime) || inLinkGroup(ctx.runtime)) {
      drawResting(playback, usePlayback.of(ctx.runtime).getState().index, ctx.runtime);
      return;
    }

    // A step taken by hand -- an arrow key, a typed frame, a row in the list --
    // is the case with a duration to spend. A playing sequence is driven from
    // the wall clock below and lands here only on the boundary, and a drag of
    // the scrub bar is playback by hand: the thumb must not lead the picture.
    const wanted =
      useScene.of(ctx.runtime).getState().settings.transition === "morph" &&
      motionWanted() &&
      !usePlayback.of(ctx.runtime).getState().playing &&
      from !== ctx.playIndex &&
      stepMorphs(from, ctx.playIndex, ctx.runtime);
    if (!wanted) {
      land();
      return;
    }

    const duration = Math.max(1, useScene.of(ctx.runtime).getState().settings.transitionDuration);
    const began = performance.now();
    let handle = 0;

    if (!playback.tween(from, ctx.playIndex, 0)) {
      land();
      return;
    }
    const step = (now: number) => {
      const phase = Math.min(1, (now - began) / duration);
      if (phase >= 1 || !playback.tween(from, ctx.playIndex, ease(phase))) {
        land();
        return;
      }
      publishPlayhead(from + (ctx.playIndex - from) * ease(phase), ctx.runtime);
      handle = window.requestAnimationFrame(step);
    };
    handle = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.playIndex, ctx.atomsKey]);

  // The playhead itself, advanced by the wall clock so that a rate the renderer
  // cannot meet drops frames rather than stretching the sequence.
  useEffect(() => {
    if (!ctx.ready || !ctx.playing || ctx.seeking || !playable(ctx.runtime)) return;
    // The frame last drawn outright, and the driver it was drawn through. A
    // rebuild while playing (a cut plane, or periodic context off, places every
    // frame again) hands over a new driver whose textures hold the reference
    // frame, so a frame drawn through the old one is not on screen any more.
    let endpoint = -1;
    let endpointBy: Playback | null = null;
    const between = (phase: number, followed?: number | null) => {
      // The rail first, and unconditionally: the playhead is moving whether
      // or not the scene between two frames is, so a page with transitions
      // off still has a head that travels rather than one that ticks.
      if (motionWanted()) travelFrames(phase, ctx.runtime);
      else publishPlayhead(usePlayback.of(ctx.runtime).getState().index, ctx.runtime);
      const playback = ctx.playbackRef.current;
      if (!playback) return;
      const state = usePlayback.of(ctx.runtime).getState();
      const drawEndpoint = (): void => {
        // A frame with no in-between is painted once, not on every RAF.
        if (endpoint === state.index && endpointBy === playback) {
          recordShown("held", state.index, state.index, 0);
          return;
        }
        if (!playback.draw(state.index)) {
          recordShown("held", state.index, state.index, 0);
          return;
        }
        endpoint = state.index;
        endpointBy = playback;
        recordShown("frame", state.index, state.index, 0);
      };
      if (useScene.of(ctx.runtime).getState().settings.transition !== "morph" || !motionWanted()) {
        drawEndpoint();
        return;
      }
      // The in-between is drawn however late the renderer is. Every display
      // frame that crosses a data frame draws once whatever it draws, and the
      // curve's weights cost no more than the frame alone: dropping the curve
      // on a slow renderer bought no time and made the motion step.
      const index = state.index;
      const next = followed === undefined ? state.nextFrame() : followed;
      if (next === null) {
        drawEndpoint();
        return;
      }
      // The wrap from the last frame back to the first is not a step the
      // sequence contains, and `stepMorphs` refuses it for that reason.
      if (!stepMorphs(index, next, ctx.runtime)) {
        drawEndpoint();
        stageLoopHead(playback, index);
        return;
      }
      // A sequence is samples of one motion, so its gaps are drawn as one
      // curve through the frames rather than as a chain of chords meeting at
      // a corner. `drawBetween` is where that choice is made, for this and
      // for the hand on the rail alike.
      if (!drawBetween(playback, index, next, phase, ctx.runtime)) {
        drawEndpoint();
        return;
      }
      recordShown("curve", index, next, phase);
      endpoint = -1;
      stageLoopHead(playback, index);
    };
    // A loop cuts from its last frame to its first. Its first two frames are
    // written to the card while the last two play, one a data frame, so the
    // cut uploads no more than any other step (`Playback.stage`).
    const stageLoopHead = (playback: Playback, index: number) => {
      const { mode } = usePlayback.of(ctx.runtime).getState();
      const count = sceneFrames(ctx.runtime)?.count ?? 0;
      if (mode === "loop" && count > 3 && index >= count - 2) playback.stage([0, 1]);
    };
    // A fetched sequence composed off the page's thread moves on only onto frames that are composed
    // (`driveFrames`): the gap under the playhead, or, `stepping`, the next one, drawn as `between` would draw it.
    // One composed on the page's thread has its frames at once, and drops frames as an embedded one does.
    const composedFor = (stepping: boolean, presents = 1): boolean => {
      const playback = ctx.playbackRef.current;
      const frames = sceneFrames(ctx.runtime);
      if (!playback || !frames) return true;
      const state = usePlayback.of(ctx.runtime).getState();
      const { settings } = useScene.of(ctx.runtime).getState();
      const moving = settings.transition === "morph" && motionWanted();
      const curve = moving && settings.playbackPath === "curve";
      let { index, direction } = state;
      if (stepping) {
        const next = state.nextFrame();
        if (next === null) return true;
        ({ index, direction } = advancePlayback(index, direction, state.mode, frames.count, 1));
      }
      const next = nextPlaybackFrame(index, direction, state.mode, frames.count);
      const ready = playback.prepared(index, moving ? next : null, curve);
      // The next gap's frame lacking is sent to the card a slice a present meanwhile, so the step swaps it in whole.
      if (ready && !stepping && next !== null) {
        const ahead = advancePlayback(index, direction, state.mode, frames.count, 1);
        const after = nextPlaybackFrame(ahead.index, ahead.direction, state.mode, frames.count);
        playback.prepared(ahead.index, moving ? after : null, curve, presents);
      }
      return ready;
    };
    // A pane of a split page is stepped by the page's clock, so every pane
    // lands on the same frame together; see `shell/follow.ts`. A lone scene
    // whose frames ask for passes plays them on this clock, through the same
    // `between` (`viewer/play-passes.ts`), so the play button is its control.
    const followed = inPane(ctx.runtime) || inLinkGroup(ctx.runtime);
    const passes = followed ? null : passLoopOf(ctx);
    const stop = followed
      ? followClock(between, ctx.runtime)
      : passes
        ? playPasses(ctx, passes, (phase) => between(phase))
        : driveFrames(
          (steps) => advanceFrames(steps, ctx.runtime),
          () => usePlayback.of(ctx.runtime).getState().fps,
          (achieved) => usePlayback.of(ctx.runtime).getState().report(achieved),
          (phase) => between(phase),
          () => usePlayback.of(ctx.runtime).getState().waits(),
          sceneFrames(ctx.runtime)?.stream?.offThread ? { ready: composedFor } : undefined,
        );
    // Stopping does not change the frame, so nothing re-renders the rail: the
    // head is left wherever the last sub-frame put it unless it is settled here.
    // Beginning a rail drag is different: the hand has already written its
    // optimistic position, and settling during this cleanup would pull the
    // head back to the old frame for a paint before the next pointer event.
    return () => {
      stop();
      if (!railIsDragged(ctx.runtime)) settleFrames(ctx.runtime);
    };
  }, [ctx.ready, ctx.playing, ctx.seeking]);

  // Camera and canvas settings, which need no geometry rebuilt.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    if (!ctx.ready || !viewer) return;
    // The spin keeps its 1°/25 ms cadence and its Y axis, and goes through the
    // same alpha-aware subject pivot the orientation gizmo uses rather than
    // turning about a generic centre.
    const spin = () => {
      const scene = ctx.sceneRef.current;
      if (!scene) return;
      const state = useScene.of(ctx.runtime).getState();
      const center = opaqueCenter(scene.groups, ctx.positionsRef.current, state.settings, state.document);
      viewer.setView(spinAbout(viewer.getView(), center, Math.PI / 180));
      viewer.draw();
    };
    const spinTimer = ctx.settings.spin ? window.setInterval(spin, 25) : 0;
    viewer.setBackgroundColor(ctx.settings.background, ctx.settings.showBackground ? 1 : 0);
    viewer.setProjection(ctx.settings.projection);
    ctx.requestDraw(viewer);
    return () => {
      if (spinTimer) window.clearInterval(spinTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    ctx.ready,
    ctx.settings.background,
    ctx.settings.showBackground,
    ctx.settings.projection,
    ctx.settings.fog,
    ctx.settings.spin,
    ctx.settings.showOutline,
    ctx.settings.ambientOcclusion,
    // The edge is written in the same per-frame callback as the contour, so a
    // change to it has to reach a frame the same way. Its width and colour cost
    // nothing but a uniform write; none of these rebuilds a buffer.
    ctx.settings.showGuestEdge,
    ctx.settings.guestEdgeThrough,
    ctx.settings.guestEdgeColor,
    ctx.settings.guestEdgeWidth,
  ]);

  // How hard the light falls, which is a property of the shaders rather than of
  // anything standing in the scene: not one atom moves and not one buffer is
  // rewritten. The markers are untouched by it — they are drawn unlit already —
  // and so is the fog, which is what carries depth here and is deliberately
  // left to carry it alone.
  useEffect(() => {
    const viewer = ctx.viewerRef.current;
    if (!ctx.ready || !viewer) return;
    ctx.sceneRef.current?.light(lightFloorFor(ctx.settings.rendering), lightDirectionFor(ctx.settings.light));
    ctx.requestDraw(viewer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.ready, ctx.settings.rendering, ctx.settings.light]);
}
