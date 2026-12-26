import type { OrthographicCamera, PerspectiveCamera } from "three";
import type { CameraFrame } from "./frame";
import type { Viewer } from "./gl/viewer";
import { sceneLens } from "./mark-scene";
import { coverObjects, coveringReport, marginPixels, type CoverCamera, type CoverScene, type TargetItem } from "./covering";

export interface CoveringOptions {
  /** CSS pixels the target's footprint is grown by. */
  margin?: number;
  /** Å the target's footprint is grown by, turned into CSS pixels at the target's middle. */
  marginAngstrom?: number;
}

/** The camera as it stands, as the rays of `covering.ts` read it. */
export function liveCamera(viewer: Viewer): CoverCamera {
  viewer.project([0, 0, 0]);
  const box = viewer.getCanvas().getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width)), height = Math.max(1, Math.round(box.height));
  const three = viewer.three as PerspectiveCamera | OrthographicCamera;
  if ((three as OrthographicCamera).isOrthographicCamera) {
    const ortho = three as OrthographicCamera;
    return { ortho: true, width, height, halfWidth: (ortho.right - ortho.left) / 2 / ortho.zoom, halfHeight: (ortho.top - ortho.bottom) / 2 / ortho.zoom };
  }
  const perspective = three as PerspectiveCamera;
  const halfHeight = Math.tan(((perspective.fov / 2) * Math.PI) / 180) / perspective.zoom;
  return { ortho: false, width, height, halfWidth: halfHeight * perspective.aspect, halfHeight };
}

/** What covers `target` in the live view, measured against the camera, canvas and drawn scene the page holds now. */
export function liveCovering(viewer: Viewer, scene: Omit<CoverScene, "inCamera" | "pieces" | "sizes">, layers: (inCamera: CoverScene["inCamera"]) => Pick<CoverScene, "pieces" | "sizes">, frame: CameraFrame, target: TargetItem | TargetItem[], options: CoveringOptions = {}): Record<string, unknown> {
  const camera = liveCamera(viewer);
  const { inCamera } = sceneLens(viewer);
  const objects = coverObjects({ ...scene, ...layers(inCamera), inCamera }, target);
  const margin = marginPixels(objects, camera, options.margin ?? 0, options.marginAngstrom ?? 0);
  return { ...coveringReport(objects, camera, margin), camera: frame };
}
