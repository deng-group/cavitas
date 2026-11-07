import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument, Vec3 } from "../src/types";
import { sitesOf } from "../src/document/sites";
import { atomRadius, drawnGroups } from "../src/viewer/drawn";
import { drawStyleFor } from "../src/lib/draw-style";
import { initialFit } from "../src/viewer/fit-scene";
import { measureFit } from "../src/viewer/gl/viewer-fit";
import { drawnMarkers } from "../src/viewer/shapes";

it("keeps exact framing against an eight-corner oracle for every degenerate envelope and signed zero", () => {
  const document = JSON.parse(readFileSync(new URL("./cut.fixture.json", import.meta.url), "utf8")).document as SceneDocument;
  const sites = sitesOf(document), settings = SettingsSchema.parse({});
  const { groups, cells } = drawnGroups(document, settings);
  const low = sites.cartesians().map(point => [...point] as Vec3);
  const high = low.map((point, site) => point.map((value, axis) => value + (site & (1 << axis) ? .13 : 0)) as Vec3);
  low[0] = [-0, 0, 1]; high[0] = [0, 0, 1];
  document.periodicContext = { id: "oracle", index: 0, tracks: low.map((_, i) => i), low, high,
    fractionalLow: low, fractionalHigh: high, units: [], required: [] };
  const oracle = measureFit(take => {
    for (const group of groups) {
      const { radii, scale, stick } = drawStyleFor(settings, document, group);
      for (const { site, offset } of group.entries) for (let corner = 0; corner < 8; corner++) {
        take((corner & 1 ? high : low)[site][0] + offset[0], (corner & 2 ? high : low)[site][1] + offset[1],
          (corner & 4 ? high : low)[site][2] + offset[2], atomRadius(sites.symbol(site), radii, scale, stick));
      }
    }
    for (const { center, radius } of [...drawnMarkers(document, settings, {}, cells), ...(document.shapes ?? [])]) {
      take(center[0], center[1], center[2], radius);
    }
  });
  expect(initialFit(document, settings, groups, cells, false)).toEqual(oracle);
});
