import { describe, expect, it } from "vitest";
import { Matrix4, OrthographicCamera, PerspectiveCamera } from "three";
import { kernelMode } from "../src/viewer/points/kernels";

describe("points pipeline transitions", () => {
  it("separates a static scene from packed playback and follows camera switches", () => {
    const ortho = new OrthographicCamera(-3, 5, 4, -2, 0.1, 100).projectionMatrix.elements;
    const perspective = new PerspectiveCamera(35, 1.7, 0.1, 100).projectionMatrix.elements;
    const modes = [kernelMode(ortho, false), kernelMode(ortho, true), kernelMode(perspective, true), kernelMode(perspective, false)];
    expect(new Set(modes.map(mode => mode.key)).size).toBe(4);
    expect(modes.map(mode => [mode.constants.ORTHOGRAPHIC, mode.constants.PACKED_FRAMES])).toEqual([[1, 0], [1, 1], [0, 1], [0, 0]]);
    expect(kernelMode(new Matrix4().fromArray(ortho).elements, false)).toEqual(modes[0]);
  });
});
