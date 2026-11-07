import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SceneDocument } from "../src/types";
import { shapeBalls, shapeLabels, shapeMeshes } from "../src/viewer/placed-shapes";

/** `shape_specs([{"at": (1, 2, 3), "shape": "cube", "size": 0.5, "text": "I"}, {"at": (4, 0, 0), "shape": "tetrahedron"}])`. */
const shapes = JSON.parse(readFileSync(new URL("./placed-shapes.fixture.json", import.meta.url), "utf8"));
const document = { shapes } as SceneDocument;

describe("shapes placed by hand", () => {
  it("draws each shape's triangles where Python put them", () => {
    const [cube, tetrahedron] = shapeMeshes(document);
    expect(cube.positions.length).toBe(12 * 9);
    expect(tetrahedron.positions.length).toBe(4 * 9);
    for (let at = 0; at < cube.positions.length; at += 3) {
      const reach = Math.hypot(cube.positions[at] - 1, cube.positions[at + 1] - 2, cube.positions[at + 2] - 3);
      expect(reach).toBeCloseTo(0.5, 5);
    }
  });

  it("labels the shapes that carry text, each beside its own shape", () => {
    const labels = shapeLabels(document);
    expect(labels.map((label) => [label.text, label.shape, label.sites.length])).toEqual([["I", 0, 0]]);
    const balls = shapeBalls(document, (point) => point, () => false);
    expect(balls[labels[0].shape!]).toMatchObject({ at: [1, 2, 3] });
    expect(balls[0]!.radius).toBeCloseTo(0.5, 5);
  });
});
