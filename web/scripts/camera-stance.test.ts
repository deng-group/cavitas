/**
 * Where the camera stands (`stance` and `fit` in `gl/camera-math.ts`, `spec/rendering/zoom.md`): where it always
 * stood while the view's depth is outside the drawn structure, and past that `CLEARANCE` in front of the structure,
 * the rotation centre still drawn at the size the view's depth asks for, in both cameras.
 */
globalThis.window ??= { devicePixelRatio: 1 } as unknown as Window & typeof globalThis;
globalThis.self ??= globalThis.window;

const three = await import("three");
import { check } from "./harness";
import { CAMERA_Z, CLEARANCE, FIELD_OF_VIEW, fit, place, stance } from "../src/viewer/gl/camera-math";

const TAN = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
const SHAPE = { width: 640, height: 480, near: -999, far: 999 };

{
  const free = stance(-40);
  const short = stance(-40, 150 + 40 - CLEARANCE);
  check("with nothing measured the camera stands where it always stood", free.depth === 190 && free.z === CAMERA_Z && free.fov === FIELD_OF_VIEW);
  check("a front exactly at the limit leaves it there", short.depth === 190 && short.z === CAMERA_Z && short.fov === FIELD_OF_VIEW);
}

{
  const distance = CAMERA_Z - 2;
  const stood = stance(distance, 6);
  check("past the limit the camera stands the clearance in front of the structure", stood.depth === 6 + CLEARANCE, String(stood.depth));
  check("and is placed that far from the rotation centre", stood.z - distance === stood.depth, String(stood.z));
  const scale = Math.tan((stood.fov * Math.PI) / 360) * stood.depth;
  check("the narrowed field of view draws the centre at the size the view's depth asks", Math.abs(scale - 2 * TAN) < 1e-12, String(scale));
}

/** Where a point on the rotation centre's plane, one angstrom across, lands in normalised device x. */
function across(camera: InstanceType<typeof three.PerspectiveCamera> | InstanceType<typeof three.OrthographicCamera>, distance: number, front: number | null): { x: number; near: number; nearest: number } {
  const stood = fit(camera, distance, { ...SHAPE, front });
  place(camera, stood);
  const point = new three.Vector3(1, 0, distance).project(camera);
  return { x: point.x, near: camera.near, nearest: stood.z - (distance + (front ?? -Infinity)) };
}

for (const [named, made] of [
  ["perspective", () => new three.PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 800)],
  ["orthographic", () => new three.OrthographicCamera(-1, 1, 1, -1, 1, 800)],
] as const) {
  const distance = CAMERA_Z - 1.5;
  const free = across(made(), distance, null);
  const stopped = across(made(), distance, 8);
  check(`${named}: the rotation centre is drawn the same size past the limit`, Math.abs(stopped.x - free.x) < 1e-9, `${stopped.x} against ${free.x}`);
  check(`${named}: the nearest drawn surface stands outside the near plane`, stopped.nearest >= CLEARANCE && stopped.nearest > stopped.near, `${stopped.nearest} against ${stopped.near}`);
  const before = made();
  fit(before, CAMERA_Z - 60, SHAPE);
  before.position.set(0, 0, CAMERA_Z);
  before.lookAt(0, 0, 0);
  before.updateMatrixWorld();
  const placedBefore = new three.Vector3(1, 0, CAMERA_Z - 60).project(before).x;
  check(`${named}: short of the limit the projection is the one of before`, across(made(), CAMERA_Z - 60, 8).x === placedBefore);
}
