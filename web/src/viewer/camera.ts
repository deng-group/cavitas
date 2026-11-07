import type { Vec3 } from "../types";
import type { Viewer } from "./gl/viewer";
import { toCamera, translationHolding } from "./pivot";

export const CAMERA_PRESETS = ["x", "y", "z", "iso"] as const;
export type CameraPreset = (typeof CAMERA_PRESETS)[number];

/** How far the camera has to turn to look down an axis it is square on to. */
const QUARTER = Math.SQRT1_2;

/**
 * The rotation that brings one signed cartesian axis towards the camera.
 *
 * These are written out as quaternions rather than assembled from `rotate`
 * calls because the orientation gizmo has to agree with them exactly: an arm it
 * draws pointing up and to the right is drawn from this same rotation matrix,
 * and a click on that arm has to bring *that* arm forward. A sign convention
 * borrowed from somebody else's `rotate` would be a second opinion on which way
 * round the scene is, and the two would eventually disagree by half a turn.
 *
 * Each one is a quarter turn about the axis that leaves the other two where a
 * reader expects them: x and z are looked down with y still up, and y is looked
 * down with z running up and down the screen.
 */
const AXIS_VIEWS: [number, number, number, number][][] = [
  [
    [0, -QUARTER, 0, QUARTER],
    [0, QUARTER, 0, QUARTER],
  ],
  [
    [QUARTER, 0, 0, QUARTER],
    [-QUARTER, 0, 0, QUARTER],
  ],
  [
    [0, 0, 0, 1],
    [0, 1, 0, 0],
  ],
];

/**
 * Look straight down one signed axis, keeping the current zoom and subject.
 *
 * `axis` is 0, 1 or 2 for x, y or z, and `sign` says which end of it faces the
 * camera. When a pivot is supplied, the translation is corrected along with
 * the rotation so that point stays where the eye already found it. Without one,
 * the point in the middle of the screen remains the pivot.
 */
export function lookAlong(
  viewer: Pick<Viewer, "getView" | "setView">,
  axis: number,
  sign: number,
  pivot: Vec3 | null = null,
): void {
  turnTo(viewer, AXIS_VIEWS[axis][sign < 0 ? 1 : 0], pivot);
}

/**
 * Look straight down any world direction, towards the camera.
 *
 * The up direction on screen is the one `AXIS_VIEWS` gives the cartesian axes:
 * y, unless the direction is nearly y itself, when z runs up the screen. So a
 * lattice whose a lies along x looks down a exactly as it looks down x.
 */
export function lookAlongDirection(
  viewer: Pick<Viewer, "getView" | "setView">,
  direction: Vec3,
  pivot: Vec3 | null = null,
): void {
  const length = Math.hypot(...direction) || 1;
  const toward = direction.map((value) => value / length) as Vec3;
  const hint: Vec3 = Math.abs(toward[1]) > 0.9 ? [0, 0, toward[1] > 0 ? -1 : 1] : [0, 1, 0];
  const along = hint[0] * toward[0] + hint[1] * toward[1] + hint[2] * toward[2];
  const upRaw = hint.map((value, axis) => value - along * toward[axis]) as Vec3;
  const upLength = Math.hypot(...upRaw);
  const up = upRaw.map((value) => value / upLength) as Vec3;
  const right: Vec3 = [
    up[1] * toward[2] - up[2] * toward[1],
    up[2] * toward[0] - up[0] * toward[2],
    up[0] * toward[1] - up[1] * toward[0],
  ];
  turnTo(viewer, quaternionOfRows(right, up, toward), pivot);
}

/** The unit quaternion of the rotation whose matrix has these three rows. */
function quaternionOfRows(first: Vec3, second: Vec3, third: Vec3): number[] {
  const m = [first, second, third];
  const trace = m[0][0] + m[1][1] + m[2][2];
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    return [(m[2][1] - m[1][2]) * s, (m[0][2] - m[2][0]) * s, (m[1][0] - m[0][1]) * s, 0.25 / s];
  }
  if (m[0][0] > m[1][1] && m[0][0] > m[2][2]) {
    const s = 2 * Math.sqrt(1 + m[0][0] - m[1][1] - m[2][2]);
    return [0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s, (m[2][1] - m[1][2]) / s];
  }
  if (m[1][1] > m[2][2]) {
    const s = 2 * Math.sqrt(1 + m[1][1] - m[0][0] - m[2][2]);
    return [(m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s, (m[0][2] - m[2][0]) / s];
  }
  const s = 2 * Math.sqrt(1 + m[2][2] - m[0][0] - m[1][1]);
  return [(m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s, (m[1][0] - m[0][1]) / s];
}

function turnTo(viewer: Pick<Viewer, "getView" | "setView">, rotation: readonly number[], pivot: Vec3 | null): void {
  const view = viewer.getView();
  const turned = [view[0], view[1], view[2], view[3], ...rotation];
  if (!pivot) {
    viewer.setView(turned);
    return;
  }
  const held = translationHolding(turned, pivot, toCamera(view, pivot));
  viewer.setView([held[0], held[1], held[2], turned[3], ...rotation]);
}

const ISO_ROTATIONS: [number, string][] = [
  [-30, "x"],
  [-35, "y"],
];

/**
 * Point the camera down a cartesian axis, keeping the current zoom and pan.
 *
 * The three axis presets are the gizmo's own snaps, so the button in the panel
 * and the arm in the corner cannot drift apart. The isometric one is a rotation
 * off that square-on start, and is rebuilt from the identity each time so it
 * lands in the same place however the scene was turned before it.
 */
export function setCameraPreset(viewer: Viewer, preset: CameraPreset): void {
  if (preset !== "iso") {
    lookAlong(viewer, CAMERA_PRESETS.indexOf(preset), 1);
    return;
  }
  const view = viewer.getView();
  viewer.setView([view[0], view[1], view[2], view[3], 0, 0, 0, 1]);
  for (const [angle, axis] of ISO_ROTATIONS) viewer.rotate(angle, axis);
}
