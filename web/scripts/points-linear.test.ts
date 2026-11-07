import { expect, it } from "vitest";
import { Matrix4, OrthographicCamera, PerspectiveCamera, Vector3 } from "three";
import { boxInView } from "../src/viewer/points/frame";
import { kernelMode } from "../src/viewer/points/kernels";

const source = { lower: [0, 0, 0] as [number, number, number], upper: [100, 100, 100] as [number, number, number] };
const size = [2000, 1240] as const;
const tile = { left: 0, top: 0, width: 2000, height: 1240 };

function framed(camera: OrthographicCamera | PerspectiveCamera, from: Vector3) {
  camera.position.copy(from);
  camera.lookAt(50, 50, 50);
  camera.updateMatrixWorld();
  return { projection: camera.projectionMatrix, size, tile, modelView: new Matrix4().copy(camera.matrixWorldInverse) };
}

it("proves a fitted box in view and refuses one that reaches past an edge, a tile or the near plane", () => {
  const reach = 87;
  const ortho = new OrthographicCamera(-reach * 1.62, reach * 1.62, reach, -reach, 1, 400);
  expect(boxInView(framed(ortho, new Vector3(250, 200, 220)), source)).toBe(true);
  const close = new OrthographicCamera(-30, 30, 20, -20, 1, 400);
  expect(boxInView(framed(close, new Vector3(250, 200, 220)), source)).toBe(false);
  // From 302 Å away the box spans about 216 to 388 Å in depth: a near plane at 250 cuts through it.
  const near = new OrthographicCamera(-reach * 1.62, reach * 1.62, reach, -reach, 250, 400);
  expect(boxInView(framed(near, new Vector3(250, 200, 220)), source)).toBe(false);
  const half = { ...framed(ortho, new Vector3(250, 200, 220)), tile: { left: 0, top: 0, width: 1000, height: 1240 } };
  expect(boxInView(half, source)).toBe(false);
  const wide = new PerspectiveCamera(45, 2000 / 1240, 1, 1000);
  expect(boxInView(framed(wide, new Vector3(250, 220, 260)), source)).toBe(true);
  expect(boxInView(framed(wide, new Vector3(120, 110, 115)), source)).toBe(false);
});

it("keys a linear splat apart from a tiled one, and never for packed frames or mixed regimes", () => {
  const P = new OrthographicCamera(-1, 1, 1, -1).projectionMatrix.elements;
  const linear = kernelMode(P, false, "points", "direct", 8, 512);
  expect(linear.constants.LINEAR_CHUNK).toBe(512);
  expect(linear.constants.TILES_PER_GROUP).toBe(1);
  expect(linear.key).not.toBe(kernelMode(P, false, "points", "direct", 8, 0).key);
  expect(kernelMode(P, true, "points", "direct", 8, 512).constants.LINEAR_CHUNK).toBe(0);
  expect(kernelMode(P, false, "mixed", "direct", 8, 512).constants.LINEAR_CHUNK).toBe(0);
});
