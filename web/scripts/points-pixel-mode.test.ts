import { expect, it } from "vitest";
import { OrthographicCamera, PerspectiveCamera } from "three";
import { pixelRegime } from "../src/viewer/points/pixel-regime";
const onlyQuads = (...args: Parameters<typeof pixelRegime>) => pixelRegime(...args) === "quads";
import { kernelMode } from "../src/viewer/points/kernels";

it("proves every element is large using the full picture's float32 uniforms", () => {
  const projection = new OrthographicCamera(-2, 2, 1.5, -1.5).projectionMatrix.elements;
  expect(onlyQuads(projection, [400, 300], [{ radius: 0.1 }, { radius: 0.02 }], 1.25)).toBe(true);
  expect(onlyQuads(projection, [400, 300], [{ radius: 0.1 }, { radius: 0.001 }], 1.25)).toBe(false);
  expect(onlyQuads(projection, [400, 300], [{ radius: 0.0125 }], 1.25)).toBe(false);
  expect(onlyQuads(projection, [400, 300], [{ radius: 0.0125002 }], 1.25)).toBe(true);
  expect(onlyQuads(projection, [400, 300], [{ radius: 0.01 }], 1.25)).toBe(false);
  expect(onlyQuads(projection, [1600, 1200], [{ radius: 0.01 }], 1.25)).toBe(true);
});

it("falls back for perspective, missing elements and unsupported numerical ranges", () => {
  const projection = new OrthographicCamera().projectionMatrix.elements;
  expect(onlyQuads(new PerspectiveCamera().projectionMatrix.elements, [400, 300], [{ radius: 1 }], 1.25)).toBe(false);
  expect(onlyQuads(projection, [400, 300], [], 1.25)).toBe(false);
  for (const radius of [0, -1, NaN, Infinity, 2 ** -140, 2 ** 127]) {
    expect(onlyQuads(projection, [400, 300], [{ radius }], 1.25)).toBe(false);
  }
  for (const denominator of [0, -1, NaN, Infinity, 2 ** -140, 2 ** 127]) {
    const changed = [...projection]; changed[0] = denominator;
    expect(onlyQuads(changed, [400, 300], [{ radius: 1 }], 1.25)).toBe(false);
  }
});

it("keeps quad-only specialization orthographic", () => {
  const ortho = new OrthographicCamera().projectionMatrix.elements;
  const perspective = new PerspectiveCamera().projectionMatrix.elements;
  for (const packed of [false, true]) {
    const mixed = kernelMode(ortho, packed), quads = kernelMode(ortho, packed, "quads");
    expect(quads.key).not.toBe(mixed.key); expect(quads.constants.QUADS_ONLY).toBe(1);
    expect(kernelMode(perspective, packed, "quads").constants.QUADS_ONLY).toBe(0);
  }
});

it("proves point-only views but keeps mixed radii and camera changes conservative", () => {
  const projection = new OrthographicCamera(-2, 2, 1.5, -1.5).projectionMatrix.elements;
  expect(pixelRegime(projection, [400, 300], [{ radius: 0.01 }, { radius: 0.001 }], 1.25)).toBe("points");
  expect(pixelRegime(projection, [400, 300], [{ radius: 0.02 }, { radius: 0.001 }], 1.25)).toBe("mixed");
  expect(pixelRegime(projection, [400, 300], [{ radius: 0.0125 }], 1.25)).toBe("mixed");
  const mode = kernelMode(projection, true, "points");
  expect(mode.constants.SPLATS_ONLY).toBe(1); expect(mode.key).toContain(":points");
});
