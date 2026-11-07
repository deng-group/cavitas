import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import type { DrawnGroup } from "../src/viewer/drawn";
import { atomRows, listed, occupancySectors } from "../src/viewer/rows";
import { elementColorValue } from "../src/lib/colors";
import { pictureLegend, type LegendDocument } from "../src/viewer/legend/legend";
import type { Pen } from "../src/viewer/legend/blocks";
import { atomMesh } from "../src/viewer/gl/instances";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import type { SceneDocument } from "../src/types";

const settings = SettingsSchema.parse({});
const mixed = occupancySectors([
  { symbol: "Co", fraction: 0.5 }, { symbol: "Ni", fraction: 0.5 },
], settings.saturation);
check("two equally occupied elements take equal sectors", mixed.length === 2 && mixed.every((part) => part.fraction === 0.5));
check("the second sector uses the minority element color", mixed[1].color === elementColorValue("Ni", settings.saturation));

const vacant = occupancySectors([{ symbol: "Co", fraction: 0.7 }], settings.saturation);
check("an unoccupied share is a white sector", vacant.length === 2 && Math.abs(vacant[1].fraction - 0.3) < 1e-12 && vacant[1].color === 0xffffff);

const group = { guest: false, central: true, context: false, entries: [{ site: 0, offset: [0, 0, 0] }] } as DrawnGroup;
const document = { sites: [{ symbol: "Co", cartesian: [0, 0, 0], fractional: [0, 0, 0] }] } as SceneDocument;
const [ordered] = listed(atomRows(group, document, settings));
check("an ordered site keeps the old draw row", JSON.stringify(ordered) === JSON.stringify({
  site: 0, offset: [0, 0, 0], radius: ordered.radius,
  color: elementColorValue("Co", settings.saturation), alpha: 1, veil: 0,
}));

document.mixedSites = { "0": [{ symbol: "Co", fraction: 0.5 }, { symbol: "Ni", fraction: 0.5 }] };
const [shared] = listed(atomRows(group, document, settings));
check("a shared site remains one draw row with its sectors", shared.site === 0 && shared.sectors?.length === 2 && shared.radius === ordered.radius);

const regularMaterial = sphereMaterial();
const mixedMaterial = sphereMaterial({}, {}, false, true);
check("ordered spheres use the original shader without a sector sampler", !regularMaterial.fragmentShader.includes("sectorRows") && !regularMaterial.uniforms.sectorRows);
const mesh = atomMesh([shared], mixedMaterial);
const sectorData = mixedMaterial.uniforms.sectorRows.value.image.data as Float32Array;
check("the GPU receives cumulative half-sphere boundaries", sectorData[0] === 0.5 && sectorData[4] === 1);
mesh.geometry.dispose();
regularMaterial.dispose();
mixedMaterial.dispose();

const legend: LegendDocument = {
  entries: [{ kind: "atoms", elements: null, sizes: "equal", labels: {}, layout: "row", width: null, title: null, size: 12, box: null }],
  layout: "column", width: null, fit: null, gap: 12, align: "start", box: null,
};
const pen: Pen = {
  ink: "#111111", ground: "#ffffff", face: "sans-serif",
  measure: (runs, size) => ({ width: runs.reduce((sum, run) => sum + run.text.length * size, 0), above: size, below: 0 }),
  write: () => {},
};
document.legend = legend;
const keys = pictureLegend(document, settings, [], pen).block?.placed(0, 0).map((part) => part.key);
check("the atom legend lists both occupants by element", JSON.stringify(keys) === JSON.stringify(["Co", "Ni"]), JSON.stringify(keys));
