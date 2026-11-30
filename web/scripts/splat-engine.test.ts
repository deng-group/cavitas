import { describe, expect, it } from "vitest";
import { Matrix4, OrthographicCamera, PerspectiveCamera } from "three";
import { engineSplatPixelsOf, ENGINE_SPLAT_PIXELS, worthSplatting } from "../src/viewer/gpu/splat-engine";

/** A 200 A cube of sites from the origin, its largest atom 0.6 A. */
const extent = { box: [0, 0, 0, 200, 200, 200], radius: 0.6 };

/** The mesh-to-view matrix of a camera at `eye` looking at the cube's centre, and its projection. */
function viewOf(camera: OrthographicCamera | PerspectiveCamera, eye: [number, number, number]) {
  camera.position.set(...eye);
  camera.lookAt(100, 100, 100);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  return { modelView: new Matrix4().copy(camera.matrixWorldInverse).elements, projection: camera.projectionMatrix.elements };
}

describe("the size bin's judgement of when a splat pays", () => {
  it("splats a far orthographic view whose atoms are about a pixel", () => {
    const { modelView, projection } = viewOf(new OrthographicCamera(-200, 200, 200, -200, 0.1, 2000), [100, 100, 900]);
    // 400 A over 452 drawn pixels: 0.6 A is 0.68 px.
    expect(worthSplatting(extent, modelView, projection, 452, ENGINE_SPLAT_PIXELS)).toBe(true);
  });
  it("keeps quads where the atoms are large or the box is mostly off the frame", () => {
    const close = viewOf(new OrthographicCamera(-20, 20, 20, -20, 0.1, 2000), [100, 100, 900]);
    expect(worthSplatting(extent, close.modelView, close.projection, 452, ENGINE_SPLAT_PIXELS)).toBe(false);
    const wide = viewOf(new OrthographicCamera(-200, 200, 200, -200, 0.1, 2000), [100, 100, 900]);
    expect(worthSplatting({ ...extent, radius: 3 }, wide.modelView, wide.projection, 452, ENGINE_SPLAT_PIXELS)).toBe(false);
  });
  it("keeps quads under perspective when the camera stands inside the box, and splats from far off", () => {
    const inside = viewOf(new PerspectiveCamera(40, 1.6, 0.1, 5000), [100, 100, 150]);
    expect(worthSplatting(extent, inside.modelView, inside.projection, 452, ENGINE_SPLAT_PIXELS)).toBe(false);
    const far = viewOf(new PerspectiveCamera(40, 1.6, 0.1, 5000), [100, 100, 900]);
    expect(worthSplatting(extent, far.modelView, far.projection, 452, ENGINE_SPLAT_PIXELS)).toBe(true);
  });
  it("takes the radius from a device profile within 0 to 4 px, else the default", () => {
    expect(engineSplatPixelsOf(null)).toBe(ENGINE_SPLAT_PIXELS);
    expect(engineSplatPixelsOf({ splat: { pixels: 2 } })).toBe(2);
    expect(engineSplatPixelsOf({ splat: { pixels: 9 } })).toBe(ENGINE_SPLAT_PIXELS);
    expect(engineSplatPixelsOf({ splat: { pixels: 0 } })).toBe(0);
  });
});
