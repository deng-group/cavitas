import type { Vec3 } from "../types";
import type { Viewer } from "./gl/viewer";
import { panned, worldPerPixel as perPixelAt } from "./gl/camera-math";

/**
 * The camera arithmetic every gesture is built out of.
 *
 * 3Dmol's view vector is `[mx, my, mz, distance, qx, qy, qz, qw]`: the first
 * three are the translation applied to the model *before* the rotation, the
 * fourth is where the whole group sits along the camera's axis, and the last
 * four are the rotation itself. A world point `p` therefore lands in camera
 * space at `R(p + m)`, which makes `-m` the one point that is both the centre of
 * the screen and the centre of rotation. Everything here follows from that: to
 * pivot somewhere else, the translation has to be rewritten on every frame so
 * the chosen point keeps the camera-space position it had when it was chosen.
 *
 * Every function is pure — a view in, a view out. The gestures compose them and
 * hand the result to `setView` exactly once per animation frame, which is both
 * how a pinch can pan and zoom at the same time without fighting itself and how
 * the viewer draws one frame per frame instead of one per input event.
 */

/** Rotate `v` by the unit quaternion `q`, or by its inverse. */
export function rotate(q: readonly number[], v: Vec3, inverse = false): Vec3 {
  const [x, y, z] = [q[0], q[1], q[2]].map((part) => (inverse ? -part : part));
  const w = q[3];
  // t = 2 * (q_vec x v), then v' = v + w * t + q_vec x t.
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [
    v[0] + w * tx + (y * tz - z * ty),
    v[1] + w * ty + (z * tx - x * tz),
    v[2] + w * tz + (x * ty - y * tx),
  ];
}

/** The Hamilton product `a * b`, in 3Dmol's `[x, y, z, w]` order. */
export function multiply(a: readonly number[], b: readonly number[]): number[] {
  return [
    a[0] * b[3] + a[3] * b[0] + a[1] * b[2] - a[2] * b[1],
    a[1] * b[3] + a[3] * b[1] + a[2] * b[0] - a[0] * b[2],
    a[2] * b[3] + a[3] * b[2] + a[0] * b[1] - a[1] * b[0],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

/** Where a world point sits in camera space under the given view. */
export function toCamera(view: number[], point: Vec3, out: Vec3 = [0, 0, 0]): Vec3 {
  // This sits in pointer hit-testing and label placement as well as the camera
  // helpers. Preserve the quaternion arithmetic exactly; bulk walkers lend
  // one output vector for their entire walk instead of allocating per atom.
  const px = point[0] + view[0];
  const py = point[1] + view[1];
  const pz = point[2] + view[2];
  const x = view[4];
  const y = view[5];
  const z = view[6];
  const w = view[7];
  const tx = 2 * (y * pz - z * py);
  const ty = 2 * (z * px - x * pz);
  const tz = 2 * (x * py - y * px);
  out[0] = px + w * tx + (y * tz - z * ty);
  out[1] = py + w * ty + (z * tx - x * tz);
  out[2] = pz + w * tz + (x * ty - y * tx);
  return out;
}

/**
 * The translation that puts `point` back at the camera-space position `target`.
 *
 * Solving `R(p + m) = target` for `m` is the whole of it. Applied after every
 * rotation step, it holds one chosen point still while the structure turns
 * around it, which is what dragging from an atom is asking for.
 */
export function translationHolding(view: number[], point: Vec3, target: Vec3): Vec3 {
  const unrotated = rotate(view.slice(4, 8), target, true);
  return [unrotated[0] - point[0], unrotated[1] - point[1], unrotated[2] - point[2]];
}

/**
 * The rotation 3Dmol's trackball reaches after a drag across the canvas.
 *
 * `dx` and `dy` are the drag measured from where it started, as fractions of
 * the canvas, and `start` is the rotation the scene carried when it began. The
 * turn is an angle of `2*pi*r` about the in-plane axis perpendicular to the
 * drag, which is 3Dmol's own formula written out: dragging half the width of
 * the canvas turns the structure halfway round, whichever way it was facing.
 *
 * It is reproduced here rather than delegated so that one `setView` can carry
 * the rotation and the pivot correction together. Handing the move to 3Dmol and
 * fixing it up afterwards drew the frame twice, once wrong and once right.
 */
export function trackball(start: readonly number[], dx: number, dy: number): number[] {
  const r = Math.hypot(dx, dy);
  if (r === 0) return [start[0], start[1], start[2], start[3]];
  const scale = Math.sin(r * Math.PI) / r;
  return multiply([scale * dy, scale * dx, 0, Math.cos(r * Math.PI)], start);
}

/** Half the extent of what the camera sees at the depth the scene is centred on. */
export interface Frustum {
  halfWidth: number;
  halfHeight: number;
}

/**
 * How much of the world one screen covers, at the depth the scene sits at.
 *
 * The same box whichever projection is in force, because that is how the
 * renderer builds them: the orthographic camera is sized from the angle the
 * perspective camera subtends *at the depth the scene is sitting at*, so
 * switching projection asks a question about parallax without also answering
 * one about framing. See `fitOrthographic` in `viewer/gl/renderer.ts`, which is
 * the authority here, and `Viewer.perPixel`, which reads the box back off the
 * camera and gets this same number.
 *
 * It said otherwise until orthographic became the default — an orthographic
 * frustum taken from the whole field of view across the *width*, which is
 * 3Dmol's convention and not this renderer's, and 32% too wide at a 3:2 canvas.
 * A pan does not fail when its scale is wrong; it travels too far, which reads
 * as the scene not quite keeping up with the finger, and it made a framing
 * recentred on a reopened panel overshoot by a third of the distance.
 */
export function frustum(viewer: Viewer, aspect: number, distance: number): Frustum {
  // The renderer clamps the same quantity before building its projection matrix.
  const depth = Math.max(1, viewer.CAMERA_Z - distance);
  const halfHeight = depth * Math.tan(((Math.PI / 180) * viewer.camera.fov) / 2);
  return { halfWidth: halfHeight * aspect, halfHeight };
}

/** The canvas as the maths wants it: a size in CSS pixels and its aspect. */
export function canvasBox(canvas: HTMLCanvasElement): {
  width: number;
  height: number;
  left: number;
  top: number;
  aspect: number;
} {
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1, box.width);
  const height = Math.max(1, box.height);
  return { width, height, left: box.left, top: box.top, aspect: width / height };
}

/** A pointer position on the canvas, as a fraction of it from the centre. */
export function normalisedPointer(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
): { x: number; y: number; aspect: number } {
  const box = canvasBox(canvas);
  return {
    x: (2 * (clientX - box.left)) / box.width - 1,
    y: 1 - (2 * (clientY - box.top)) / box.height,
    aspect: box.aspect,
  };
}

/** How far the world moves under one screen pixel at the centre depth. */
export function worldPerPixel(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  distance: number,
): number {
  return perPixelAt(canvasBox(canvas).height, distance, viewer.camera.fov);
}

/**
 * The view that slides the scene by a screen offset, in CSS pixels; see
 * `panned` in `gl/camera-math.ts`, which a split's page uses too.
 */
export function panBy(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  view: number[],
  dx: number,
  dy: number,
): number[] {
  if (dx === 0 && dy === 0) return view;
  return panned(view, dx, dy, canvasBox(canvas).height, viewer.camera.fov);
}

/**
 * The view that magnifies the scene by `factor` about one point on the canvas.
 *
 * Zoom is multiplicative because that is what a pinch is: the fingers report a
 * ratio, and a wheel notch is only a ratio someone chose in advance. A factor
 * of 2 makes the scene twice the size on screen; a factor of 0.5 halves it, and
 * the two undo one another exactly, which a signed step in camera distance
 * never quite does.
 *
 * The scene is then slid so the world point under the anchor stays under it.
 * Scaling happens about the middle of the canvas, so without that correction
 * the thing being examined drifts away from the pointer or the pinch that was
 * aimed at it, and the zoom has to be chased with a pan.
 */
/**
 * The view that rolls the scene about the camera's own axis, around one point.
 *
 * A twist of two fingers is a turn in the plane of the glass, so it is a turn
 * about the axis pointing back at the viewer and about nothing else: the
 * structure spins where it stands rather than tumbling. Camera-space z is that
 * axis, and a rotation about it composes on the left of the view's own rotation,
 * the same side `trackball` puts its increment on.
 *
 * The anchor is held the way `zoomAbout` holds one. Turning camera space about
 * the axis through the anchor rather than through the middle of the canvas is
 * what keeps the point between the fingers between the fingers; the anchor's
 * depth never enters it, because a turn about z leaves z alone.
 */
export function rollAbout(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  view: number[],
  radians: number,
  clientX: number,
  clientY: number,
): number[] {
  if (!radians || !Number.isFinite(radians)) return view;
  const half = radians / 2;
  const roll = [0, 0, Math.sin(half), Math.cos(half)];
  const turned = multiply(roll, view.slice(4, 8));
  const box = canvasBox(canvas);
  const size = frustum(viewer, box.aspect, view[3]);
  const pointer = normalisedPointer(canvas, clientX, clientY);
  const anchor: Vec3 = [pointer.x * size.halfWidth, pointer.y * size.halfHeight, 0];
  const moved = rotate(roll, anchor);
  // The camera-space correction that puts the anchor back, carried through the
  // new rotation because the view's translation is applied before it.
  const held = rotate(turned, [anchor[0] - moved[0], anchor[1] - moved[1], 0], true);
  return [
    view[0] + held[0],
    view[1] + held[1],
    view[2] + held[2],
    view[3],
    turned[0],
    turned[1],
    turned[2],
    turned[3],
  ];
}

export function zoomAbout(
  viewer: Viewer,
  canvas: HTMLCanvasElement,
  view: number[],
  factor: number,
  clientX: number,
  clientY: number,
): number[] {
  if (!(factor > 0) || factor === 1) return view;
  const box = canvasBox(canvas);
  const before = frustum(viewer, box.aspect, view[3]);
  // The camera sits at CAMERA_Z and the scene at `distance`, so the gap between
  // them is what the frustum is measured from and what a zoom actually changes.
  const depth = Math.max(1, viewer.CAMERA_Z - view[3]);
  // 3Dmol's own floor: the scene may not be pulled through the camera.
  const wanted = Math.max(1, depth / factor);
  const distance = viewer.CAMERA_Z - wanted;
  if (distance === view[3]) return view;
  const after = frustum(viewer, box.aspect, distance);
  const pointer = normalisedPointer(canvas, clientX, clientY);
  const held = rotate(
    view.slice(4, 8),
    [
      pointer.x * (after.halfWidth - before.halfWidth),
      pointer.y * (after.halfHeight - before.halfHeight),
      0,
    ],
    true,
  );
  return [
    view[0] + held[0],
    view[1] + held[1],
    view[2] + held[2],
    distance,
    view[4],
    view[5],
    view[6],
    view[7],
  ];
}

/**
 * The view that turns the scene about a world axis, holding the middle still.
 *
 * A world point `p` lands in camera space at `R(p + m)`, so `-m` is the point in
 * the middle of the screen. Turning the scene about that point by `A` leaves
 * `m` alone and composes on the right: `R'(p + m) = R(A(p + m))`. That is the
 * whole difference between this and `trackball`, which turns about an axis in
 * the plane of the glass and composes on the left — here the axis is one the
 * structure carries with it, so the turn has to happen underneath the camera's
 * own rotation rather than on top of it.
 *
 * It is what the gizmo's rings are dragged through: a ring is a circle drawn in
 * the plane of two of the cell's axes, and dragging round it turns the scene
 * about the third. Handing it the axis the camera is looking down turns the
 * scene in the plane of the glass instead, which is the roll the outer ring
 * asks for, and needs no second formula: rotating about `R⁻¹(z)` on the right
 * is rotating about camera z on the left.
 */
export function turnAbout(view: number[], axis: Vec3, radians: number): number[] {
  const length = Math.hypot(axis[0], axis[1], axis[2]);
  if (!radians || !Number.isFinite(radians) || length === 0) return view;
  const scale = Math.sin(radians / 2) / length;
  const turn = [axis[0] * scale, axis[1] * scale, axis[2] * scale, Math.cos(radians / 2)];
  const turned = multiply(view.slice(4, 8), turn);
  return [view[0], view[1], view[2], view[3], turned[0], turned[1], turned[2], turned[3]];
}

/**
 * The default 3Dmol spin, held around a chosen world point.
 *
 * 3Dmol's `spin` rotates around the generic centre in its rotation group. The
 * scene's subject can be elsewhere — especially when periodic context is
 * faded — so the translation has to be rewritten with the same point-holding
 * step used by a drag. A null point keeps the library's original centre.
 */
export function spinAbout(view: number[], point: Vec3 | null, radians: number): number[] {
  const turned = turnAbout(view, [0, 1, 0], radians);
  if (!point) return turned;
  const held = translationHolding(turned, point, toCamera(view, point));
  return [held[0], held[1], held[2], ...turned.slice(3)];
}
