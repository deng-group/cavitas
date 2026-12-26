import type { SceneDocument, Settings } from "../types";
import type { DrawnLayer } from "../state/scene-layers";
import type { Viewer } from "./gl/viewer";
import type { ViewportContext } from "./viewport-context";
import { RegionStage } from "./gl/region-layer";
import { regionVolume } from "./region-volume";
import { arrivalDuration } from "./shapes";
import { sceneFrames, usePlayback } from "../state/playback";
import { rideOf, type FrameworkRide } from "./framework-ride";
import { poseOf } from "./frame-pose";
import { motionWanted } from "./blend";

/** One scene layer's regions in one viewer. */
interface Staged {
  stage: RegionStage;
  /** The document they were last brought up to, which says whether the next is a step along one run. */
  document: SceneDocument | null;
  /** What carries them through frames that have none of their own. */
  ride: FrameworkRide | null;
}
const staged = new WeakMap<Viewer, Map<string, Staged>>();
const stagedBy = (viewer: Viewer): Iterable<Staged> => staged.get(viewer)?.values() ?? [];

/**
 * The regions `viewer` draws (`gl/region-layer.ts`), a stage a layer, brought up to `document` and the settings: unchanged
 * regions are restyled in place, new ones arrive over the marker transition and the old ones leave.
 */
export function stageRegions(ctx: ViewportContext, viewer: Viewer, document: SceneDocument, layers: readonly DrawnLayer[]): RegionStage[] {
  let held = staged.get(viewer);
  if (!held) staged.set(viewer, (held = new Map()));
  const { settings } = ctx, textures = ctx.texturesRef.current;
  const values = textures ? ctx.sharedUniforms(textures, settings) : {};
  const wanted = new Map(layers.flatMap(({ id, layer }) => layer.regions ? [[id, layer.regions] as const] : []));
  for (const id of wanted.keys()) if (!held.has(id)) {
    const stage = new RegionStage(() => ctx.requestDraw(viewer));
    const index = usePlayback.of(ctx.runtime).getState().index;
    stage.place(index, index, 0);
    held.set(id, { stage, document: null, ride: null });
  }
  for (const [id, one] of held) {
    const regions = wanted.get(id);
    const volume = regions ? regionVolume(regions, document, settings, ctx.cellsRef.current) : null;
    // Regions on their way out keep moving as they did.
    if (regions) one.ride = regions.standsFor && rideOf(document, sceneFrames(ctx.runtime), regions.standsFor);
    const before = one.document;
    one.document = document;
    one.stage.warp.place(one.ride, poseOf(viewer));
    if (alongRun(before, document) && slides(settings)) one.stage.step(volume, values, ctx.stepDuration(), ctx.stepCurve());
    else one.stage.show(volume, values, arrivalDuration(settings));
  }
  return [...held.values()].map(({ stage }) => stage);
}

/** A step from one frame of a followed run to the next moves each region's surface across, as the atoms slide. */
const alongRun = (before: SceneDocument | null, now: SceneDocument): boolean =>
  before?.selectionRun !== undefined && before.selectionRun === now.selectionRun && before.selectionIndex !== now.selectionIndex;
const slides = (settings: Settings): boolean => settings.transition === "morph" && motionWanted();

/** The regions `viewer` draws, placed `phase` of the way from frame `from` to frame `to`, their walls where the framework on screen carries them. */
export function placeRegions(viewer: Viewer, from: number, to: number, phase: number): void {
  for (const { stage, ride } of stagedBy(viewer)) {
    stage.place(from, to, phase);
    stage.warp.place(ride, poseOf(viewer));
  }
}

/** Frame `frame` was written for `viewer` anew, perhaps with more of it arrived. */
export function regionsBound(viewer: Viewer, frame: number): void {
  for (const { ride } of stagedBy(viewer)) ride?.forget(frame);
}

/** Lay a pass loop's fade over `viewer`'s regions (`viewer/pass-fade.ts`). */
export function dimRegions(viewer: Viewer, value: number): void {
  for (const { stage } of stagedBy(viewer)) stage.dim(value);
}

/** Let go of everything `viewer`'s regions hold. */
export function releaseRegions(viewer: Viewer | null): void {
  if (!viewer) return;
  for (const { stage } of stagedBy(viewer)) stage.dispose();
  staged.delete(viewer);
}
