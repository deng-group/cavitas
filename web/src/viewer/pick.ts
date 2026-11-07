import type { PointSet, Vec3 } from "../types";
import type { Viewer } from "./gl/viewer";
import { canvasBox, frustum, normalisedPointer, toCamera } from "./pivot";

/** How near the pointer a point has to project to count as clicked on, in px. */
const REACH = 26;

/** A finger covers more of the screen than a pointer does, so it reaches further. */
const TOUCH_REACH = 44;

/**
 * The drawn point nearest the pointer, or null if the click landed on nothing.
 *
 * A molecular viewer's own picking answers questions about atoms — which model, which
 * residue — and needs the click to land inside a rendered sphere. What a pivot
 * wants is looser and cheaper: the nearest thing to the pointer within a
 * fingertip's reach, whichever cell it was drawn in, so that clicking just
 * beside a bond still turns the scene about that bond rather than snapping back
 * to the middle of the lattice. Every candidate is projected once per click,
 * which for a few thousand atoms is well under a frame.
 *
 * Ties in screen space are broken by depth, so a click through a stack of
 * periodic copies takes the one nearest the camera rather than the first one in
 * the list.
 */
export function pickPoint(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  candidates: PointSet,
  reachPixels = REACH,
): Vec3 | null {
  const view = viewer.getView();
  const box = canvasBox(canvas);
  const pointer = normalisedPointer(canvas, clientX, clientY);
  const { halfWidth, halfHeight } = frustum(viewer, box.aspect, view[3]);
  if (!(halfHeight > 0)) return null;
  // A pixel is this much of the frustum's half-height at the centre depth.
  const perPixel = (2 * halfHeight) / box.height;
  const reach = reachPixels * perPixel;
  const wanted = { x: pointer.x * halfWidth, y: pointer.y * halfHeight };
  const depth = viewer.camera.standoff;
  const camera: Vec3 = [0, 0, 0];
  const ortho = viewer.camera.ortho;

  let best: Vec3 | null = null;
  let bestScore = reach * reach;
  let bestDepth = -Infinity;
  candidates.forEach((point) => {
    toCamera(view, point, camera);
    // Perspective foreshortening: a point behind the centre plane covers fewer
    // pixels, so its offset is scaled to the plane the reach is measured in.
    // An orthographic camera foreshortens nothing, and the offset stands as it is.
    const scale = ortho ? 1 : depth / (depth - camera[2]);
    if (!(scale > 0)) return;
    const dx = camera[0] * scale - wanted.x;
    const dy = camera[1] * scale - wanted.y;
    const score = dx * dx + dy * dy;
    if (score > bestScore || (score === bestScore && camera[2] <= bestDepth)) return;
    best ??= [0, 0, 0];
    best[0] = point[0];
    best[1] = point[1];
    best[2] = point[2];
    bestScore = score;
    bestDepth = camera[2];
  });
  return best;
}

/**
 * Which drawn atom a click landed on, as an index into `points`, or -1.
 *
 * Where `pickPoint` wants the nearest thing to turn about, this answers the
 * question a selection asks: which atom is that. The front-most sphere the
 * pointer is inside wins, so a click on an atom never picks the one buried
 * behind it, however much nearer that one's centre is; a click beside every
 * sphere takes the nearest centre within reach, as the pivot does, because a
 * small atom drawn a few pixels across is otherwise hard to hit at all.
 *
 * `radii` are the drawn radii in Å; one at or below zero is not drawn and is
 * passed over. It is O(points), once per click.
 */
export function pickAtom(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
  points: readonly Vec3[],
  radii: readonly number[],
  reachPixels = REACH,
): number {
  const view = viewer.getView();
  const box = canvasBox(canvas);
  const pointer = normalisedPointer(canvas, clientX, clientY);
  const { halfWidth, halfHeight } = frustum(viewer, box.aspect, view[3]);
  if (!(halfHeight > 0)) return -1;
  const perPixel = (2 * halfHeight) / box.height;
  const reach = reachPixels * perPixel;
  const wanted = { x: pointer.x * halfWidth, y: pointer.y * halfHeight };
  const depth = viewer.camera.standoff;
  const camera: Vec3 = [0, 0, 0];
  const ortho = viewer.camera.ortho;

  let inside = -1;
  let insideDepth = -Infinity;
  let near = -1;
  let nearScore = reach * reach;
  let nearDepth = -Infinity;
  for (let index = 0; index < points.length; index += 1) {
    if (!(radii[index] > 0)) continue;
    toCamera(view, points[index], camera);
    const scale = ortho ? 1 : depth / (depth - camera[2]);
    if (!(scale > 0)) continue;
    const dx = camera[0] * scale - wanted.x;
    const dy = camera[1] * scale - wanted.y;
    const score = dx * dx + dy * dy;
    const radius = radii[index] * scale;
    if (score <= radius * radius && camera[2] > insideDepth) {
      inside = index;
      insideDepth = camera[2];
    }
    if (score < nearScore || (score === nearScore && camera[2] > nearDepth)) {
      near = index;
      nearScore = score;
      nearDepth = camera[2];
    }
  }
  return inside >= 0 ? inside : near;
}

/**
 * The centre of what is actually on the canvas, as a world point.
 *
 * A drag that starts on empty canvas is not asking to turn the scene about any
 * particular atom, but it is asking to turn it about what can be seen. The
 * conventional answer is to rotate about `-m`, the point the framing was
 * centred on, and that point stops being the middle of the picture the moment
 * the scene is panned or the lattice is repeated asymmetrically: the structure
 * then swings around somewhere off to one side, which is not what dragging the background looks
 * like it should do.
 *
 * The answer is read off the atoms rather than off the camera. Every drawn
 * point is projected once, those landing inside the canvas are averaged, and
 * the mean is the world point the visible picture is centred on. Averaging in
 * world space is the same as averaging on screen, because the camera transform
 * is affine — so the point this returns is exactly the middle of what is
 * visible, and holding it still is what turning the scene about it means.
 *
 * With nothing on screen at all there is no visible centre to speak of and the
 * whole set is averaged instead, which is where the scene was framed to begin
 * with.
 */
export function visibleCenter(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  candidates: PointSet,
): Vec3 | null {
  const view = viewer.getView();
  const box = canvasBox(canvas);
  const { halfWidth, halfHeight } = frustum(viewer, box.aspect, view[3]);
  if (!(halfHeight > 0)) return null;
  const depth = viewer.camera.standoff;
  const camera: Vec3 = [0, 0, 0];
  const ortho = viewer.camera.ortho;

  const total: Vec3 = [0, 0, 0];
  const seen: Vec3 = [0, 0, 0];
  let all = 0;
  let onScreen = 0;
  candidates.forEach((point) => {
    total[0] += point[0];
    total[1] += point[1];
    total[2] += point[2];
    all += 1;
    toCamera(view, point, camera);
    const scale = ortho ? 1 : depth / (depth - camera[2]);
    if (!(scale > 0)) return;
    if (Math.abs(camera[0] * scale) > halfWidth) return;
    if (Math.abs(camera[1] * scale) > halfHeight) return;
    seen[0] += point[0];
    seen[1] += point[1];
    seen[2] += point[2];
    onScreen += 1;
  });
  if (!all) return null;
  const [sum, count] = onScreen ? [seen, onScreen] : [total, all];
  return [sum[0] / count, sum[1] / count, sum[2] / count];
}

export { REACH as POINTER_REACH, TOUCH_REACH };
