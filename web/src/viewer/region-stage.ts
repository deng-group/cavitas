import type { SceneDocument } from "../types";
import type { Viewer } from "./gl/viewer";
import type { ViewportContext } from "./viewport-context";
import { RegionStage } from "./gl/region-layer";
import { regionVolume } from "./placed-shapes";
import { arrivalDuration } from "./shapes";
import { usePlayback } from "../state/playback";
import { motionWanted } from "./blend";

const stages = new WeakMap<Viewer, RegionStage>();
/** The document each viewer's regions were last brought up to, which says whether the next is a step along one run. */
const staged = new WeakMap<Viewer, SceneDocument>();

/**
 * The cavity regions `viewer` draws (`gl/region-layer.ts`), brought up to `document` and the settings: unchanged
 * regions are restyled in place, new ones arrive over the marker transition and the old ones leave.
 */
export function stageRegions(ctx: ViewportContext, viewer: Viewer, document: SceneDocument): RegionStage {
  let stage = stages.get(viewer);
  if (!stage) {
    const made = new RegionStage(() => ctx.requestDraw(viewer));
    stages.set(viewer, made);
    stage = made;
    const index = usePlayback.of(ctx.runtime).getState().index;
    stage.place(index, index, 0);
  }
  const textures = ctx.texturesRef.current;
  const volume = regionVolume(document, ctx.settings, ctx.cellsRef.current, ctx.overrides);
  const values = textures ? ctx.sharedUniforms(textures, ctx.settings) : {};
  const before = staged.get(viewer);
  staged.set(viewer, document);
  // A step from one frame of a followed run to the next moves each region's surface across, as the atoms slide.
  const alongRun = before !== undefined && before.selectionRun !== undefined && before.selectionRun === document.selectionRun &&
    before.selectionIndex !== document.selectionIndex;
  if (alongRun && ctx.settings.transition === "morph" && motionWanted()) stage.step(volume, values, ctx.stepDuration(), ctx.stepCurve());
  else stage.show(volume, values, arrivalDuration(ctx.settings));
  return stage;
}

/** The regions `viewer` draws, placed `phase` of the way from frame `from` to frame `to`. */
export function placeRegions(viewer: Viewer, from: number, to: number, phase: number): void {
  stages.get(viewer)?.place(from, to, phase);
}

/** Lay a pass loop's fade over `viewer`'s regions (`viewer/pass-fade.ts`). */
export function dimRegions(viewer: Viewer, value: number): void {
  stages.get(viewer)?.dim(value);
}

/** Let go of everything `viewer`'s regions hold. */
export function releaseRegions(viewer: Viewer | null): void {
  if (!viewer) return;
  stages.get(viewer)?.dispose();
  stages.delete(viewer);
  staged.delete(viewer);
}
