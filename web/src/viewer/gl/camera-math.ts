import { Matrix4, type Camera, type Object3D, type OrthographicCamera, type PerspectiveCamera } from "three";

/**
 * The camera as arithmetic: where a view puts the scene, how the camera is
 * fitted to it, and how a view travels between panes of different shapes.
 *
 * Every pane works these out for itself, and a linked view carried between
 * panes is read with the same arithmetic it was written with, so every pane
 * gets the same numbers to the last bit.
 */

/** Where the camera sits, and what every fitted distance is measured against. */
export const CAMERA_Z = 150;

/** The default field of view, in degrees, which the panel does not expose. */
export const FIELD_OF_VIEW = 20;

/** Air kept between the camera and the nearest drawn surface, in angstroms (`spec/rendering/zoom.md`). */
export const CLEARANCE = 1;

/**
 * What a camera is fitted against: the drawn size in CSS pixels, the slab either side of the rotation centre, and
 * how far the drawn surfaces reach towards the camera from the rotation centre (`front`), null where nothing says.
 */
export interface Shape {
  width: number;
  height: number;
  near: number;
  far: number;
  front?: number | null;
  /** A picture-plane move laid over the projection (`viewer/lens.ts`); absent or `NO_LENS` for none. */
  lens?: Lens;
  /** How many times the page's own box this one is, for a picture; absent for once. */
  enlarged?: number;
}

/**
 * A move of the picture in its own plane, after the projection: normalised device coordinates are scaled by `scale`
 * about the canvas's middle and moved by `x` and `y`. The camera, its view and every number the panel shows stay as
 * they are; only where the picture lands on the canvas changes (`viewer/lens.ts`).
 */
export interface Lens {
  scale: number;
  x: number;
  y: number;
}

/** The picture where the projection puts it. */
export const NO_LENS: Lens = { scale: 1, x: 0, y: 0 };

const lensMatrix = new Matrix4();

/** Lay `lens` over the camera's projection, as `runOnUp` lays its stretch: culling, picking and sizes in pixels read it. */
export function applyLens(camera: Camera, lens: Lens): void {
  if (lens.scale === 1 && lens.x === 0 && lens.y === 0) return;
  lensMatrix.set(lens.scale, 0, 0, lens.x, 0, lens.scale, 0, lens.y, 0, 0, 1, 0, 0, 0, 0, 1);
  camera.projectionMatrix.premultiply(lensMatrix);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
}

/** Where the camera stands: its depth from the rotation centre, its z in the scene, its field of view in degrees. */
export interface Stance {
  depth: number;
  z: number;
  fov: number;
}

/** What a view is read against when it travels: the canvas height, how much of its shorter side it spends across, and the free band's shift. */
export interface Band {
  height: number;
  narrowness: number;
  shift: number;
}

/** Put the scene where `view` says: `subject` carries the translation, `orientation` the pull-back and the turn. */
export function pose(view: readonly number[], subject: Object3D, orientation: Object3D): void {
  subject.position.set(view[0], view[1], view[2]);
  orientation.position.z = view[3];
  orientation.quaternion.set(view[4], view[5], view[6], view[7]);
  subject.updateMatrix();
  orientation.updateMatrix();
}

/**
 * How far the camera is from the scene's rotation centre. The pull-back is
 * applied to the scene rather than to the camera, so it is `CAMERA_Z` *minus*
 * a negative `distance`.
 */
function depth(distance: number): number {
  return Math.max(CAMERA_Z - distance, 1);
}

/**
 * Where the camera stands for a scene pulled back by `distance`: at the view's own depth, or, where that would put it
 * inside the drawn structure, `CLEARANCE` in front of the structure's `front`, with the field of view narrowed so the
 * rotation centre is drawn at the size the view's depth asks for. Short of the limit it is the camera of before.
 */
export function stance(distance: number, front: number | null = null): Stance {
  const asked = depth(distance);
  const floor = front === null ? -Infinity : front + CLEARANCE;
  if (!(floor > asked)) return { depth: asked, z: CAMERA_Z, fov: FIELD_OF_VIEW };
  const half = Math.atan((Math.tan((FIELD_OF_VIEW * Math.PI) / 360) * asked) / floor);
  return { depth: floor, z: distance + floor, fov: (half * 360) / Math.PI };
}

/** Put the camera where `stood` says, looking down its axis at the origin. */
export function place(camera: PerspectiveCamera | OrthographicCamera, stood: Stance): void {
  camera.position.set(0, 0, stood.z);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
}

/** Fit the camera to a scene pulled back by `distance`, drawn at `shape`; returns where it stands. */
export function fit(camera: PerspectiveCamera | OrthographicCamera, distance: number, shape: Shape): Stance {
  const aspect = shape.width / Math.max(shape.height, 1);
  const stood = stance(distance, shape.front ?? null);
  // The walls are given relative to the rotation centre, so they are offsets
  // from the camera-to-centre depth: `near` is negative and `far` positive.
  const near = Math.max(stood.depth + shape.near, 0.1);
  const far = stood.depth + shape.far;
  if ((camera as OrthographicCamera).isOrthographicCamera) {
    // Sized from the angle the perspective camera subtends at exactly the depth
    // the scene is sitting at, so toggling projection asks a question about
    // parallax without also answering one about framing.
    const orthographic = camera as OrthographicCamera;
    const half = Math.tan((FIELD_OF_VIEW * Math.PI) / 360) * depth(distance);
    orthographic.left = -half * aspect;
    orthographic.right = half * aspect;
    orthographic.top = half;
    orthographic.bottom = -half;
    orthographic.near = near;
    orthographic.far = far;
  } else {
    const perspective = camera as PerspectiveCamera;
    perspective.aspect = aspect;
    perspective.fov = stood.fov;
    perspective.near = near;
    perspective.far = far;
  }
  camera.updateProjectionMatrix();
  if (shape.lens) applyLens(camera, shape.lens);
  // The view's height in CSS pixels of the page, beside the projection made for it: a mark sized in CSS pixels on the
  // screen (the cavity regions' outline, a density cloud's dots) reads its density off the window it is drawn in against
  // this, in a lone canvas, a pane, and a picture that is enlarged, denser or tiled.
  camera.userData.cssHeight = shape.height / (shape.enlarged ?? 1);
  return stood;
}

/** World units a CSS pixel spans at the rotation centre, for a canvas `height` tall and a field of view of `fov` degrees. */
export function worldPerPixel(height: number, distance: number, fov = FIELD_OF_VIEW): number {
  // The renderer clamps the same quantity before building its projection matrix.
  const halfHeight = Math.max(1, CAMERA_Z - distance) * Math.tan(((Math.PI / 180) * fov) / 2);
  return (2 * halfHeight) / Math.max(1, height);
}

/**
 * The pull-back that draws the rotation centre at `pixelsPerAngstrom` CSS pixels to the ångström on a canvas `height`
 * CSS pixels tall: the inverse of `worldPerPixel`, so a picture holds one scale whatever its structure and its size
 * (`length_scale`, `spec/figure/picture.md`). A parallel projection draws every depth at that scale; a perspective one
 * draws the rotation centre at it.
 */
export function distanceForScale(pixelsPerAngstrom: number, height: number, fov = FIELD_OF_VIEW): number {
  const depth = Math.max(1, height) / (pixelsPerAngstrom * 2 * Math.tan(((Math.PI / 180) * fov) / 2));
  return CAMERA_Z - Math.max(1, depth);
}

/** Turn a vector by the quaternion `q`, or by its inverse. */
export function rotate(q: readonly number[], v: readonly [number, number, number], inverse = false): [number, number, number] {
  const [x, y, z] = [q[0], q[1], q[2]].map((part) => (inverse ? -part : part));
  const w = q[3];
  // t = 2 * (q_vec x v), then v' = v + w * t + q_vec x t.
  const tx = 2 * (y * v[2] - z * v[1]);
  const ty = 2 * (z * v[0] - x * v[2]);
  const tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

/**
 * The view that slides the scene by a screen offset, in CSS pixels. Screen
 * offsets are camera-space offsets scaled by the frustum, and the view's
 * translation is applied before the rotation, so the offset is turned back
 * through the rotation before it is added. `dy` follows the screen, downwards.
 */
export function panned(view: readonly number[], dx: number, dy: number, height: number, fov = FIELD_OF_VIEW): number[] {
  if (dx === 0 && dy === 0) return [...view];
  const perPixel = worldPerPixel(height, view[3], fov);
  if (!Number.isFinite(perPixel)) return [...view];
  const delta = rotate(view.slice(4, 8), [dx * perPixel, -dy * perPixel, 0], true);
  return [view[0] + delta[0], view[1] + delta[1], view[2] + delta[2], view[3], view[4], view[5], view[6], view[7]];
}

/**
 * A view as it travels between panes, from a pane's own: centred on the
 * canvas rather than on the free band, and zoomed by the pane's shorter side
 * rather than by the canvas's height.
 */
export function travelling(view: readonly number[], band: Band): number[] {
  const centred = panned(view, -band.shift, 0, band.height);
  centred[3] = CAMERA_Z - (CAMERA_Z - centred[3]) * band.narrowness;
  return centred;
}

/** A travelling view, set down into a pane's own free band and shape. */
export function standing(view: readonly number[], band: Band): number[] {
  const sized = [...view];
  sized[3] = CAMERA_Z - (CAMERA_Z - sized[3]) / band.narrowness;
  return panned(sized, band.shift, 0, band.height);
}

/**
 * A pane's opening framing as the link measures views against it: the translation it opened at and the gap between
 * the camera and the scene then (`viewer/frame.ts`, `CameraHome`).
 */
export interface Framing {
  readonly t: readonly [number, number, number];
  readonly depth: number;
}

/** The depth a relative view is written at: any constant works, it only has to be the same on both ends. */
const REFERENCE_DEPTH = 100;

/**
 * A view measured against a pane's opening framing (`spec/split/linked-camera.md`): the offset as a share of the
 * framing's depth and the depth as a share of it, so another pane sets the same shares against its own framing and
 * a small structure moves at the same pace on screen as a large one. The rotation travels as it is.
 */
export function relativeTo(view: readonly number[], framing: Framing, cameraZ: number): number[] {
  const scale = REFERENCE_DEPTH / Math.max(1e-9, framing.depth);
  const depth = Math.max(1e-9, cameraZ - view[3]);
  return [
    (view[0] - framing.t[0]) * scale,
    (view[1] - framing.t[1]) * scale,
    (view[2] - framing.t[2]) * scale,
    cameraZ - depth * scale,
    view[4], view[5], view[6], view[7],
  ];
}

/** A relative view set against a pane's own opening framing: the inverse of `relativeTo`. */
export function fromRelative(view: readonly number[], framing: Framing, cameraZ: number): number[] {
  const scale = Math.max(1e-9, framing.depth) / REFERENCE_DEPTH;
  return [
    framing.t[0] + view[0] * scale,
    framing.t[1] + view[1] * scale,
    framing.t[2] + view[2] * scale,
    cameraZ - (cameraZ - view[3]) * scale,
    view[4], view[5], view[6], view[7],
  ];
}

const stretch = new Matrix4();

/**
 * Run a camera's picture on up `above` CSS pixels past the top of a box `height` tall, for one draw into a viewport
 * that much taller: the box's own rows come out where they were, and the rows above are the same view carried on.
 * Only the projection moves, so everything that reads it — culling, burial, a point's size in pixels — sees the
 * taller picture. Returns what puts the projection back.
 */
export function runOnUp(camera: Camera, height: number, above: number): () => void {
  const saved = camera.projectionMatrix.clone();
  const savedInverse = camera.projectionMatrixInverse.clone();
  const s = height / (height + above);
  stretch.set(1, 0, 0, 0, 0, s, 0, s - 1, 0, 0, 1, 0, 0, 0, 0, 1);
  camera.projectionMatrix.premultiply(stretch);
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  const cssHeight = camera.userData.cssHeight as number;
  camera.userData.cssHeight = cssHeight / s;
  return () => {
    camera.userData.cssHeight = cssHeight;
    camera.projectionMatrix.copy(saved);
    camera.projectionMatrixInverse.copy(savedInverse);
  };
}

