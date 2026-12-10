import { rootOf } from "../state/runtime";
import type { Mat3, Vec3 } from "../types";
import { multiply } from "./pivot";
import { framesBesidePanel } from "./lens";

/**
 * The camera as six angles and offsets and one zoom, rather than as a view vector.
 *
 * The camera is held as `[mx, my, mz, distance, qx, qy, qz, qw]` — a
 * translation, a position along the camera's axis, and a quaternion. None of
 * those three is a number anyone would type. The scene panel therefore reads and
 * writes the same triplets a guest pose is written in, and for the same reason:
 * a view found by dragging can be pinned in a script, and a view described in a
 * script can be typed back in.
 *
 * `angles` are extrinsic x-y-z Euler degrees, exactly as `rotationFromAngles`
 * and `cavitas.rotation_from_angles` define them, so the convention a pose uses
 * is the convention the camera uses. `offset` is in angstroms, and is where the
 * middle of the screen sits relative to where the opening framing put it.
 * `zoom` is a multiplier on that same framing: 1 is the whole scene fitted, 2 is
 * twice as close.
 *
 * Every quantity is relative to `CameraHome` for the same reason a pose is
 * relative to the pose its search reported: zero has to mean something, and
 * "where this scene opened" is the only origin that means the same thing for a
 * unit cell and for a five-by-five block of them.
 */
export interface CameraFrame {
  angles: Vec3;
  offset: Vec3;
  zoom: number;
}

/** The framing every camera number is measured from: `Fit All`, unrotated. */
export interface CameraHome {
  /** The view vector that framing left behind; only its translation is read. */
  view: number[];
  /** The camera-to-scene depth it sat at, which is what a zoom of 1 means. */
  depth: number;
  /**
   * How narrow the band it framed was, `min(1, width / height)`: a fit stands further back on a narrow band
   * (`gl/viewer-fit.ts`), so a linked view reads `depth` as that band had it. Absent on a home made with no canvas.
   */
  narrowness?: number;
  /** How far right of the canvas's middle the fit moved the framing, in pixels (`bandShift` then). */
  shift?: number;
  /** The canvas's height then, in pixels: what `shift` is measured against. */
  height?: number;
}

/** The camera as the scene opens: square on, centred, whole structure in view. */
export const HOME_FRAME: CameraFrame = { angles: [0, 0, 0], offset: [0, 0, 0], zoom: 1 };

/**
 * The centre of every lattice cell currently drawn as one block.
 *
 * A cell's own centre is half way along each lattice vector. The average of
 * the drawn cell offsets then moves that centre to the middle of the repeated
 * block, whether the repeat grows around the central cell or to one side of it.
 * `origin` is where the cell under study starts, in fractions of each vector.
 */
export function latticeBlockCentre(
  matrix: Mat3,
  offsets: readonly Vec3[],
  origin: Vec3 = [0, 0, 0],
): Vec3 {
  const average: Vec3 = [0, 0, 0];
  for (const offset of offsets) {
    for (let axis = 0; axis < 3; axis += 1) average[axis] += offset[axis];
  }
  const count = offsets.length || 1;
  return [0, 1, 2].map(
    (axis) =>
      average[axis] / count +
      [0, 1, 2].reduce((sum, row) => sum + (origin[row] + 0.5) * matrix[row][axis], 0),
  ) as Vec3;
}

/**
 * Move a view just enough for `after` to occupy `before`'s screen position.
 *
 * The first three view values translate world coordinates before the existing
 * rotation and projection. Adding the point's opposite displacement therefore
 * keeps its projected position and depth exact without changing zoom or turn.
 */
export function viewHoldingPoint(view: number[], before: Vec3, after: Vec3): number[] {
  return [
    view[0] + before[0] - after[0],
    view[1] + before[1] - after[1],
    view[2] + before[2] - after[2],
    ...view.slice(3),
  ];
}

/**
 * The horizontal band of the canvas nobody is standing on.
 *
 * The canvas remains full-bleed while the surfaces float over it, so its
 * geometric centre is not the centre of the part a person can actually see, and
 * its width is not the width a structure has to fit inside. There are two of
 * those surfaces and they take opposite edges — the list on the left, the panel
 * on the right — so the visible band runs from whichever edge the list leaves
 * to whichever edge the panel begins at. Returning the two edges in pixels
 * keeps that layout fact separate from the camera's world units: the framing
 * takes its aspect from the band's width and `panBy` performs the
 * projection-aware conversion of its centre at the fitted depth.
 *
 * An overlay that does not stand strictly inside the viewport — notably the
 * full-window mobile panel — leaves no side-by-side viewing area and is ignored
 * rather than allowed to collapse the band to nothing.
 */
export function visibleBand(
  viewport: { left: number; width: number },
  onLeft?: { right: number } | null,
  onRight?: { left: number } | null,
): { from: number; to: number } {
  const right = viewport.left + viewport.width;
  const from = inside(onLeft?.right, viewport) ? (onLeft as { right: number }).right : viewport.left;
  const to = inside(onRight?.left, viewport) ? (onRight as { left: number }).left : right;
  if (!(to > from)) return { from: viewport.left, to: right };
  return { from, to };
}

/**
 * The strip of canvas a framing has to fit inside and sit in the middle of.
 *
 * Read off the surfaces rather than off the settings that open them: a width
 * somebody dragged, a list that is collapsed at this window size, and a panel
 * animating shut are all facts about the document and none of them is a
 * boolean in the store. A pane of a split page has one more surface, standing
 * in the page rather than in the pane — the page's list — and the page
 * says how far in it reaches as `--shell-edge`. The page's rail alone (`--shell-rail`) takes nothing: it stands over
 * the leftmost pane, which is as wide as the others and frames its structure in the middle as they do (user,
 * 2026-11-09: "the left vertical drag should take no space").
 */
export function usableBand(canvas: HTMLCanvasElement): { from: number; to: number } {
  const box = canvas.getBoundingClientRect();
  const root = rootOf(canvas);
  const strip = root.querySelector<HTMLElement>(".strip-frame-open .strip-pane")?.getBoundingClientRect();
  // A canvas that frames its scene beside the panel by a lens (`lens.ts`) frames it here as if the panel were shut.
  const panel = framesBesidePanel(canvas) ? null : root.querySelector<HTMLElement>(".panel-frame-open .panel-pane")?.getBoundingClientRect();
  const reach = parseFloat(root.style.getPropertyValue("--shell-edge")) || 0;
  const edge = reach > (parseFloat(root.style.getPropertyValue("--shell-rail")) || 0) ? reach : 0;
  const left = Math.max(strip?.right ?? box.left, box.left + edge);
  return visibleBand(box, left > box.left ? { right: left } : null, panel);
}

/**
 * How much of its shorter side a pane spends across: the canvas's width over its height, capped at one. The panels,
 * the list and the page's rail are overlays that stand over a structure without resizing it, so they take nothing
 * from it.
 */
export function narrowness(canvas: HTMLCanvasElement): number {
  return Math.min(1, Math.max(1, canvas.clientWidth) / (canvas.clientHeight || 1));
}

/** How far the middle of the usable band stands right of the canvas's middle, in pixels. */
export function bandShift(canvas: HTMLCanvasElement): number {
  const box = canvas.getBoundingClientRect();
  const band = usableBand(canvas);
  return (band.from + band.to) / 2 - (box.left + box.right) / 2;
}

/** Whether an overlay's inner edge falls within the canvas, leaving a band beside it. */
function inside(edge: number | undefined, viewport: { left: number; width: number }): boolean {
  return edge !== undefined && edge > viewport.left && edge < viewport.left + viewport.width;
}

const TO_DEGREES = 180 / Math.PI;
const TO_RADIANS = Math.PI / 180;

/**
 * How short the column carrying x has to get before x stops being recoverable.
 *
 * That column's length is the cosine of the middle angle, so it shrinks to
 * nothing at a quarter turn about y, where the x and z rotations turn about the
 * same axis. Below this there is no direction left in it to read an angle from.
 */
const GIMBAL = 1e-9;

/**
 * The unit quaternion for an extrinsic x-y-z rotation, in the `[x,y,z,w]` order
 * the view vector uses.
 *
 * Extrinsic x-then-y-then-z composes as `Rz · Ry · Rx`, and quaternions compose
 * in that same order, so the three axis rotations are simply multiplied up.
 */
export function anglesToQuaternion(angles: Vec3): number[] {
  const [x, y, z] = angles.map((value) => (value * TO_RADIANS) / 2);
  return multiply(
    [0, 0, Math.sin(z), Math.cos(z)],
    multiply([0, Math.sin(y), 0, Math.cos(y)], [Math.sin(x), 0, 0, Math.cos(x)]),
  );
}

/**
 * The extrinsic x-y-z angles of a rotation, in degrees.
 *
 * The rotation matrix is read off the quaternion and then matched term for term
 * against the one `rotationFromAngles` builds, which is what makes a camera
 * angle and a pose angle the same kind of number.
 *
 * A quarter turn about y flattens the decomposition: the x and z rotations then
 * turn about the same axis and only their difference is recoverable. The x is
 * given up rather than split arbitrarily, so the answer stays a function of the
 * rotation instead of one of the several triples that would reproduce it.
 *
 * The middle angle is taken with `atan2` against the length of the column it
 * came from rather than with `asin`. Both are the same angle; only the first
 * one keeps its digits near the quarter turn, where `asin` is reading a
 * derivative that has gone to infinity and gives back 89.999999 for 90.
 */
export function quaternionToAngles(quaternion: readonly number[]): Vec3 {
  const [x, y, z, w] = quaternion;
  const m00 = 1 - 2 * (y * y + z * z);
  const m01 = 2 * (x * y - w * z);
  const m10 = 2 * (x * y + w * z);
  const m11 = 1 - 2 * (x * x + z * z);
  const m20 = 2 * (x * z - w * y);
  const m21 = 2 * (y * z + w * x);
  const m22 = 1 - 2 * (x * x + y * y);
  const across = Math.hypot(m21, m22);
  const pitch = Math.atan2(-m20, across) * TO_DEGREES;
  if (across < GIMBAL) {
    return [0, pitch, Math.atan2(-m01, m11) * TO_DEGREES];
  }
  return [Math.atan2(m21, m22) * TO_DEGREES, pitch, Math.atan2(m10, m00) * TO_DEGREES];
}

/**
 * How far the camera stands from the scene under a view.
 *
 * The camera sits at `CAMERA_Z` and the scene is pushed to `view[3]`, so the gap
 * between them is what a zoom changes and what the frustum is measured from.
 * The floor is applied: the scene may not be pulled through the camera.
 */
function depthOf(distance: number, cameraZ: number): number {
  return Math.max(1, cameraZ - distance);
}

/** Record a framing as the origin every later camera number is measured from. */
export function homeFrom(view: number[], cameraZ: number, canvas?: HTMLCanvasElement): CameraHome {
  const home: CameraHome = { view: view.slice(), depth: depthOf(view[3], cameraZ) };
  if (canvas) {
    home.narrowness = fittedNarrowness(canvas);
    home.shift = bandShift(canvas);
    home.height = Math.max(1, canvas.getBoundingClientRect().height);
  }
  return home;
}

/** How narrow the band a fit frames is, as the fit reads it: the narrower half-angle over the vertical one. */
export function fittedNarrowness(canvas: HTMLCanvasElement): number {
  const band = usableBand(canvas);
  return Math.min(1, Math.max(1e-6, band.to - band.from) / (canvas.clientHeight || 1));
}

/** Read a view vector as the six numbers and one multiplier the panel shows. */
export function frameOf(view: number[], home: CameraHome, cameraZ: number): CameraFrame {
  return {
    angles: quaternionToAngles(view.slice(4, 8)),
    // `-m` is the world point at the middle of the screen, so the offset from
    // the opening framing is the difference of the translations, negated.
    offset: [home.view[0] - view[0], home.view[1] - view[1], home.view[2] - view[2]],
    zoom: home.depth / depthOf(view[3], cameraZ),
  };
}

/** Build the view vector those same numbers describe. */
export function viewFrom(frame: CameraFrame, home: CameraHome, cameraZ: number): number[] {
  const zoom = Number.isFinite(frame.zoom) && frame.zoom > 0 ? frame.zoom : 1;
  const quaternion = anglesToQuaternion(frame.angles);
  return [
    home.view[0] - frame.offset[0],
    home.view[1] - frame.offset[1],
    home.view[2] - frame.offset[2],
    cameraZ - Math.max(1, home.depth / zoom),
    quaternion[0],
    quaternion[1],
    quaternion[2],
    quaternion[3],
  ];
}

/** Whether the camera has been moved away from the framing the scene opened at. */
export function cameraIsMoved(frame: CameraFrame): boolean {
  return (
    Math.abs(frame.zoom - 1) > 1e-6 ||
    [0, 1, 2].some(
      (axis) => Math.abs(frame.angles[axis]) > 1e-6 || Math.abs(frame.offset[axis]) > 1e-6,
    )
  );
}
