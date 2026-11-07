

import { morphedCoordinates } from "./rigid";

import { useScene } from "../state/store";

import { ease } from "./blend";
import { usePlayback } from "../state/playback";

import { type MemberStep } from "./step";

import { type Viewer } from "./gl/viewer";

import { type Positions } from "./gl/positions";
import { type DrawnScene } from "./gl/scene";

import type { SitePoints, Vec3 } from "../types";

import type { ViewportContext } from "./viewport-context";
import { flatten, blendPoints } from "./viewport-helpers";

export function motionLogic(ctx: ViewportContext) {

  /**
   * How long a step onto the next member takes, and how it spends that time.
   *
   * Stepping by hand is an arrival: one structure is being read, then another,
   * and the ease carries the second one in. Playing is not an arrival — it is a
   * rate. The clock has already decided that a frame lasts `1000 / fps`, so a
   * step that spent the panel's own 240 ms inside an 83 ms interval would still
   * be sliding when the next frame was due, and an ease applied at both ends of
   * every frame is a sequence that stutters twelve times a second rather than
   * one that runs. So while the clock is running the duration is the interval
   * and the curve is the identity, which is the same rule the packed path
   * already follows: the tween fills the interval rather than taking a duration
   * of its own.
   */
  const stepDuration = (): number =>
    usePlayback.of(ctx.runtime).getState().playing
      ? Math.max(1, 1000 / Math.max(0.001, usePlayback.of(ctx.runtime).getState().fps))
      : Math.max(1, useScene.of(ctx.runtime).getState().settings.transitionDuration);

  const stepCurve = (): ((phase: number) => number) =>
    usePlayback.of(ctx.runtime).getState().playing ? (phase) => phase : ease;

  /** Give up a step in flight, so nothing is left holding the coordinates. */
  const stopStep = (): void => {
    window.cancelAnimationFrame(ctx.stepRef.current);
    ctx.stepRef.current = 0;
    ctx.landsRef.current = 0;
    ctx.runningStepRef.current = null;
  };

  /**
   * Slide the atoms of the member that was on screen onto the one that is.
   *
   * The geometry is already the new member's — its bonds, its guests, its
   * markers — because the two structures agree site for site, which is the only
   * case this runs in. What moves is where the atoms are, and in this renderer
   * that is a uniform: both sets of positions are bound at once and the shader
   * mixes them, so an in-between costs one float and no rebuild.
   *
   * The layers standing among the atoms are given the same phase. A cell edge
   * is fixed, but a cross-boundary bond and a declined contact's dashes both
   * name the two sites they run between, so they would otherwise stay at the
   * member the step started from.
   */
  const runStep = (
    viewer: Viewer,
    scene: DrawnScene,
    textures: Positions,
    step: MemberStep,
    settled: SitePoints,
    duration: number,
    began = performance.now(),
    curve = stepCurve(),
  ): void => {
    ctx.runningStepRef.current = { step, settled, began, duration };
    ctx.landsRef.current = began + duration;
    const phase = (value: number): void => {
      textures.mixAt(value);
      scene.uniform("phase", value);
      scene.uniform("curved", 0);
      for (const layer of ctx.standingLayers()) {
        layer.uniform("phase", value);
        layer.uniform("curved", 0);
      }
    };
    let between: Vec3[] = step.from;
    // The solved pose a turning unit needs, written into one buffer for the
    // life of the step. `flatten` allocated a fresh `Float32Array` of every
    // site on every display frame of a rigid slide, which is the one place in
    // this loop that asked the collector for memory while the picture moved.
    let solved: Float32Array | null = null;

    textures.hold(flatten(step.from));
    textures.reach(flatten(step.to));
    phase(0);
    // The scene effect has already written the member this is landing on into
    // the points the fog and the picking read. This is where it is starting
    // from, taken now rather than on the first frame of the slide.
    ctx.positionsRef.current = step.from;

    const land = (): void => {
      ctx.stepRef.current = 0;
      ctx.landsRef.current = 0;
      ctx.runningStepRef.current = null;
      // Settled on the document's own coordinates rather than on where the
      // slide ended: the two differ by a lattice vector for an atom that
      // crossed a cell face, and every other reader of this scene — the
      // markers, the clearance, an export — is written against the document.
      ctx.holdPositions(settled);
      ctx.positionsRef.current = settled;
      phase(0);
      viewer.draw();
    };

    const tick = (now: number): void => {
      const travelled = Math.min(1, (now - began) / duration);
      if (travelled >= 1) {
        land();
        return;
      }
      const eased = curve(travelled);
      phase(eased);
      // Where the atoms are part way through, for the fog and the picking. The
      // card does this arithmetic itself and never hands it back, so the two
      // things that read world positions on the CPU would otherwise be a whole
      // step behind for as long as the slide lasts.
      between = step.turns?.length
        ? morphedCoordinates(step.from, step.to, eased, step.turns, between === step.from ? undefined : between)
        : blendPoints(step.from, step.to, eased, between === step.from ? undefined : between);
      if (step.turns?.length) {
        solved ??= new Float32Array(between.length * 3);
        for (let site = 0; site < between.length; site += 1) solved.set(between[site], site * 3);
        textures.solve(solved);
        phase(0);
      }
      ctx.positionsRef.current = between;
      viewer.draw();
      ctx.stepRef.current = window.requestAnimationFrame(tick);
    };
    tick(performance.now());
  };
return { stepDuration, stepCurve, stopStep, runStep };
}
