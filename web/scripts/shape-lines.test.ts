import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { SceneDocument } from "../src/types";
import { shapeBalls, shapeLabels, shapeMeshes } from "../src/viewer/placed-shapes";
import { swatches } from "../src/viewer/legend/swatches";
import type { Pen } from "../src/viewer/legend/blocks";
import type { ShapeLegendEntry } from "../src/viewer/legend/legend";

/**
 * `shape_specs` of three lines (a dashed C–H···O from (0,0,0) to (2.5,0,0) with text "a", a solid C···F from (0,1,0)
 * to (0,1,3), a second dashed C–H···O from (1,1,1) to (2,2,2)) and `legend_spec("shapes", ...)` of them.
 */
const fixture = JSON.parse(readFileSync(new URL("./shape-lines.fixture.json", import.meta.url), "utf8"));
const document = { shapes: fixture.shapes } as SceneDocument;
const entry = fixture.legend.entries[0] as ShapeLegendEntry;

const pen: Pen = {
  ink: "#1f1e1c",
  ground: "#ffffff",
  face: "sans-serif",
  measure: (runs, size) => ({ width: runs.reduce((sum, run) => sum + run.text.length * 0.5 * size * run.scale, 0), above: 0.78 * size, below: 0.24 * size }),
  write: () => {},
};

describe("lines placed by hand", () => {
  it("draws each line's rods between its two ends, no further than its half width from the segment", () => {
    const meshes = shapeMeshes(document);
    expect(meshes.length).toBe(3);
    // 12 sides, each a side quad (2 triangles) and its two end caps' triangles: 48 triangles a rod, 9 floats a triangle.
    expect(meshes.map((mesh) => mesh.positions.length / (48 * 9))).toEqual([8, 1, 5]);
    const [dashed] = meshes;
    for (let at = 0; at < dashed.positions.length; at += 3) {
      const [x, y, z] = [dashed.positions[at], dashed.positions[at + 1], dashed.positions[at + 2]];
      expect(x).toBeGreaterThanOrEqual(-1e-6);
      expect(x).toBeLessThanOrEqual(2.5 + 1e-6);
      expect(Math.hypot(y, z)).toBeLessThanOrEqual(0.05 + 1e-6);
    }
  });

  it("frames a line as the ball round its middle and labels it there", () => {
    const balls = shapeBalls(document, (point) => point, () => false);
    expect(balls[0]).toMatchObject({ at: [1.25, 0, 0] });
    expect(balls[0]!.radius).toBeCloseTo(1.25 + 0.05, 6);
    expect(shapeLabels(document).map((label) => [label.text, label.shape])).toEqual([["a", 0]]);
  });

  it("keys one swatch per label, a line glyph in the label's colour and style", () => {
    const placed = swatches(entry.swatches, { layout: "column", size: 12 }, pen).placed(0, 0);
    expect(placed.map((swatch) => [swatch.text, swatch.color, swatch.glyph])).toEqual([
      ["C–H···O hydrogen bond", "#d1495b", "dashed"],
      ["C···F contact", "#2e86ab", "solid"],
    ]);
    // The glyph column is two em wide, so the words start 2 em and a 0.45 em space in.
    expect(placed[0].width).toBeCloseTo(2 * 12 + 0.45 * 12 + "C–H···O hydrogen bond".length * 6, 6);
  });
});
