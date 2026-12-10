/**
 * `length_scale`: the pull-back that draws an ångström at a given number of CSS pixels, checked as arithmetic.
 *
 * The claim is that a picture's scale is the canvas height over the frustum's height in ångströms, so the depth
 * `distanceForScale` sets gives back exactly the scale asked for through `worldPerPixel`, the quantity a pan and the
 * projection both read, on any canvas; and that an orthographic camera fitted at that depth spans that many
 * ångströms across its height, whatever structure it was fitted to before.
 */

import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";

import { check } from "./harness";
import { CAMERA_Z, distanceForScale, fit, worldPerPixel } from "../src/viewer/gl/camera-math";

const close = (left: number, right: number, tolerance = 1e-9) => Math.abs(left - right) <= tolerance * Math.max(1, Math.abs(right));

for (const [scale, height] of [[40, 960], [23.6, 400], [7.5, 1200], [118, 2000]]) {
  const distance = distanceForScale(scale, height);
  check(
    `${scale} pixels to the angstrom on a canvas ${height} tall is ${scale} pixels to the angstrom through worldPerPixel`,
    close(1 / worldPerPixel(height, distance), scale),
    `got ${1 / worldPerPixel(height, distance)}`,
  );
}

// Two canvases of different shapes and sizes at one scale: an orthographic camera fitted to each spans its own height
// in pixels over the same number of pixels to the angstrom, so a cell edge is drawn the same length on both.
for (const [width, height] of [[1280, 960], [480, 480], [2000, 700]]) {
  const camera = new OrthographicCamera();
  const distance = distanceForScale(40, height);
  fit(camera, distance, { width, height, near: -50, far: 50 });
  check(
    `an orthographic camera at 40 pixels to the angstrom on ${width} x ${height} spans ${height / 40} angstroms top to bottom`,
    close(camera.top - camera.bottom, height / 40),
    `spans ${camera.top - camera.bottom}`,
  );
  check(
    `and ${width / 40} angstroms across on ${width} x ${height}`,
    close(camera.right - camera.left, width / 40),
    `spans ${camera.right - camera.left}`,
  );
}

// A perspective camera draws the rotation centre at the scale: a one-angstrom step there projects to that many pixels.
{
  const height = 960;
  const distance = distanceForScale(40, height);
  const camera = new PerspectiveCamera();
  const stood = fit(camera, distance, { width: 1280, height, near: -50, far: 50 });
  camera.position.set(0, 0, stood.z);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const centre = new Vector3(0, 0, distance).project(camera);
  const step = new Vector3(0, 1, distance).project(camera);
  const pixels = ((step.y - centre.y) / 2) * height;
  check("a perspective camera draws one angstrom at the rotation centre 40 pixels tall", close(pixels, 40, 1e-6), `drew ${pixels}`);
}

check("a scale the camera cannot come close enough for stops it at the depth floor", distanceForScale(1e9, 960) === CAMERA_Z - 1);
