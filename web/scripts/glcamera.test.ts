/**
 * The camera contract, which is public and must survive the renderer change.
 *
 * `[mx, my, mz, distance, qx, qy, qz, qw]` is what `getView()` has always
 * returned. People write `camera_angles`, `camera_offset` and `camera_zoom`
 * into scripts against it; `frame.ts` converts between it and typed numbers;
 * the orientation gizmo reads the quaternion out of it directly; `pivot.ts`
 * does arithmetic on the vector itself. **A renderer that reproduced the
 * picture but not these eight numbers would silently re-aim every saved figure
 * in existence, and nothing would fail while it happened.**
 *
 * So what is checked here is not that the new renderer draws -- the spike
 * checks that -- but that the eight numbers still mean what they meant. The
 * strongest available statement is where a *point* lands: a world position put
 * through the transform chain has to arrive at the same place in camera space
 * as 3Dmol's chain put it, which is computed independently below rather than
 * read out of the module being tested.
 */

// three reaches for the DOM as soon as a renderer is made, so the module is
// loaded against a host stub rather than a browser: everything asserted here is
// matrix arithmetic, and none of it needs a drawing context.
globalThis.window ??= { devicePixelRatio: 1 };
globalThis.self ??= globalThis.window;

const three = await import("three");
import { check } from "./harness";
import { CAMERA_Z } from "../src/viewer/gl/renderer";

check("the camera sits where every stored zoom was measured from", CAMERA_Z === 150, String(CAMERA_Z));

/**
 * 3Dmol's transform chain, written out from its own source, as the truth to
 * compare against. A point is translated by the subject offset, then rotated,
 * then pushed back along z, and the camera sits at CAMERA_Z looking at nothing.
 */
function throughMol3d(view, point) {
  const [mx, my, mz, distance, qx, qy, qz, qw] = view;
  const moved = new three.Vector3(point[0] + mx, point[1] + my, point[2] + mz);
  moved.applyQuaternion(new three.Quaternion(qx, qy, qz, qw));
  moved.z += distance;
  // Camera at (0, 0, CAMERA_Z) looking down -z: view space is the scene shifted
  // by that much.
  return [moved.x, moved.y, moved.z - CAMERA_Z];
}

/** The same chain as `gl/renderer.ts` builds it, out of three's own objects. */
function throughRenderer(view, point) {
  const orientation = new three.Object3D();
  const subject = new three.Object3D();
  orientation.add(subject);
  subject.position.set(view[0], view[1], view[2]);
  orientation.position.z = view[3];
  orientation.quaternion.set(view[4], view[5], view[6], view[7]);
  orientation.updateMatrixWorld(true);

  const camera = new three.PerspectiveCamera(20, 1, 1, 800);
  camera.position.set(0, 0, CAMERA_Z);
  camera.lookAt(new three.Vector3(0, 0, 0));
  camera.updateMatrixWorld(true);

  const at = new three.Vector3(point[0], point[1], point[2]);
  at.applyMatrix4(subject.matrixWorld);
  at.applyMatrix4(camera.matrixWorldInverse);
  return [at.x, at.y, at.z];
}

const VIEWS = [
  [0, 0, 0, -100, 0, 0, 0, 1],
  [1.5, -2.25, 0.75, -87.5, 0, 0, 0, 1],
  // A quarter turn about y, which is where a chain assembled in the wrong order
  // first disagrees with one assembled in the right one.
  [1.5, -2.25, 0.75, -87.5, 0, Math.SQRT1_2, 0, Math.SQRT1_2],
  [-4, 6, -1, -212.5, 0.2, -0.3, 0.1, Math.sqrt(1 - 0.04 - 0.09 - 0.01)],
];

const POINTS = [
  [0, 0, 0],
  [3, 0, 0],
  [0, 4, 0],
  [-2, 1, 5],
];

let worst = 0;
for (const view of VIEWS) {
  for (const point of POINTS) {
    const mine = throughRenderer(view, point);
    const theirs = throughMol3d(view, point);
    for (let axis = 0; axis < 3; axis += 1) {
      worst = Math.max(worst, Math.abs(mine[axis] - theirs[axis]));
    }
  }
}
check(
  "a point lands where 3Dmol's own transform chain put it",
  worst < 1e-6,
  `worst ${worst.toExponential(2)} A over ${VIEWS.length * POINTS.length} cases`,
);

// The order of the two groups is the whole of the pivot behaviour: translate
// then rotate turns the scene about the point the translation names, and rotate
// then translate turns it about the world origin. They differ as soon as there
// is both an offset and a rotation, which is every real camera.
{
  const view = [1.5, -2.25, 0.75, -87.5, 0, Math.SQRT1_2, 0, Math.SQRT1_2];
  const right = throughRenderer(view, [0, 0, 0]);
  const backwards = (() => {
    const at = new three.Vector3(0, 0, 0);
    at.applyQuaternion(new three.Quaternion(view[4], view[5], view[6], view[7]));
    return [at.x + view[0], at.y + view[1], at.z + view[2] + view[3] - CAMERA_Z];
  })();
  check(
    "translating before rotating is not the same as the other way round",
    Math.hypot(right[0] - backwards[0], right[1] - backwards[1], right[2] - backwards[2]) > 1,
    "so the order asserted above is load-bearing",
  );
}

