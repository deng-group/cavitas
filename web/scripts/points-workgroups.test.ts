import { expect, it } from "vitest";
import { OrthographicCamera, PerspectiveCamera } from "three";
import { tileBatchFor } from "../src/viewer/points/workgroups";
import { kernelMode } from "../src/viewer/points/kernels";

it("fits power-of-two lane partitions to source occupancy and rejects invalid overrides", () => {
  expect([1, 2, 4, 8, 10, 32, 64, 100].map(mean => tileBatchFor(mean, true))).toEqual([64, 32, 16, 8, 4, 2, 1, 1]);
  for (const mean of [0, -1, NaN, Infinity]) expect(tileBatchFor(mean, true)).toBe(1);
  for (const request of [0, 3, 65, "bad"]) expect(tileBatchFor(8, true, request)).toBe(1);
  for (const request of [1, 2, 4, 8, 16, 32, 64]) {
    expect(tileBatchFor(8, true, String(request))).toBe(request);
    expect(tileBatchFor(8, false, request)).toBe(1);
  }
});

it("preserves unbatched scheduling whenever quads could be listed, including packed perspective", () => {
  for (const camera of [new OrthographicCamera(), new PerspectiveCamera()]) for (const packed of [false, true]) {
    const p = camera.projectionMatrix.elements;
    for (const regime of ["mixed", "quads"] as const) expect(kernelMode(p, packed, regime, "direct", 8).constants.TILES_PER_GROUP).toBe(1);
    const pointMode = kernelMode(p, packed, "points", "direct", 8);
    expect(pointMode.constants.TILES_PER_GROUP).toBe(camera.isOrthographicCamera || !packed ? 8 : 1);
  }
});
