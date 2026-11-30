/**
 * The axis display, as a saved picture carries it.
 *
 * The drawing is the one on screen: the live triad's SVG, with the custom
 * properties it is painted with written in, so the picture cannot show a
 * different triad from the viewer. Where it stands is `axesPlacement` against
 * the bare canvas, with no rail or list beside it, because a picture has none;
 * in a cropped picture it stands past the structure's corner, clear of every atom.
 */
import type { SceneDocument, Settings, Vec3 } from "../types";
import { cellOffset } from "../lib/math";
import { loadImage } from "./crop";
import type { Viewer } from "./gl/viewer";
import { axesPlacement, blockCorners, boundsOf, type Rect } from "./axes-layout";
import { AXES_STILL } from "../settings/schema-layout";
import type { Overlay } from "./screenshot";

export function axesOverlay(
  viewer: Viewer,
  host: HTMLElement,
  settings: Settings,
  document: SceneDocument,
): Overlay | undefined {
  const live = host.parentElement?.querySelector<SVGSVGElement>(".scene-gizmo svg");
  if (!settings.axes.show || !live) return undefined;
  // A saved picture draws a share of the view at the size every still has drawn, so a figure made again comes out
  // as it did, whatever window it was made from.
  const axes = settings.axes.unit === "view" ? { ...settings.axes, unit: "px" as const, size: AXES_STILL } : settings.axes;
  const canvas = { width: host.clientWidth, height: host.clientHeight };
  const box = boundsOf(blockCorners(document.lattice, settings).map((corner) => viewer.project(corner)));
  const point = viewer.project(cellOffset(document.lattice.matrix, axes.point as Vec3));
  const look = getComputedStyle(live);
  const markup = new XMLSerializer()
    .serializeToString(live)
    .replace(/var\((--[\w-]+)\)/g, (_whole, name: string) => look.getPropertyValue(name).trim() || "transparent");
  return {
    place: () => axesPlacement(canvas, axes, box, point),
    ...(axes.anchor === "picture" ? { outside: { corner: axes.corner, gap: axes.margin } } : {}),
    async draw(painter, square) {
      // Rasterised at the size it is drawn, not scaled up from a small bitmap.
      const side = Math.round(square.size);
      const sized = markup.replace("<svg", `<svg width="${side}" height="${side}"`);
      const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`);
      painter.drawImage(image, square.left, square.top, side, side);
    },
  };
}

/** The lattice box as the camera stands, in CSS pixels of the canvas: the bounds of its projected corners. */
export function cellBounds(viewer: Viewer, settings: Settings, document: SceneDocument): Rect {
  return boundsOf(blockCorners(document.lattice, settings).map((corner) => viewer.project(corner)));
}

/** The lattice box's middle across the canvas, in CSS pixels. */
export function boxMiddle(viewer: Viewer, settings: Settings, document: SceneDocument): number {
  const box = cellBounds(viewer, settings, document);
  return (box.left + box.right) / 2;
}
