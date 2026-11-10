import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import { drawnGroups } from "../src/viewer/drawn";
import { cellFit } from "../src/viewer/fit-scene";

it("frames a scene on its cell alone: centred on it, the sphere through its farthest corner", () => {
  const document = JSON.parse(readFileSync(new URL("./cut.fixture.json", import.meta.url), "utf8")).document as SceneDocument;
  const settings = SettingsSchema.parse({});
  const [a, b, c] = document.lattice.matrix;
  const diagonal = (sa: number, sb: number, sc: number) => [0, 1, 2].map((axis) => sa * a[axis] + sb * b[axis] + sc * c[axis]);
  const fit = cellFit(document, settings, drawnGroups(document, settings).cells, false);
  for (let axis = 0; axis < 3; axis += 1) expect(fit.centre[axis]).toBeCloseTo(diagonal(1, 1, 1)[axis] / 2, 9);
  const farthest = Math.max(...[[1, 1, 1], [1, 1, -1], [1, -1, 1], [-1, 1, 1]].map((signs) => Math.hypot(...diagonal(signs[0], signs[1], signs[2]))));
  expect(fit.radius).toBeCloseTo(Math.max(2.5, farthest / 2), 9);
});
