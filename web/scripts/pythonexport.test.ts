
import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";/**
 * What the panel tells Python it drew.
 *
 * Python writes the models and structures this panel asks for, and it writes
 * them from this description alone: the cells that are up and how faded each
 * is, every cavity marker where the panel put it, and the sizes the sliders
 * were left at. A field that goes missing here does not fail — it produces a
 * model that quietly disagrees with the screen, which is the thing worth
 * catching.
 */

import { startBuiltIn } from "../src/features";
import { onlyRuntime } from "../src/state/runtime";
import { drawingRequest, exportRequest, PANEL_EXPORT_VERSION } from "../src/lib/exportRequest";
import { settingsSnippet } from "../src/lib/snippet";

const document = {
  lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]] },
  sites: [
    { symbol: "C", cartesian: [4, 5, 5], fractional: [0.4, 0.5, 0.5] },
    { symbol: "O", cartesian: [6, 5, 5], fractional: [0.6, 0.5, 0.5] },
  ],
  cavities: [
    {
      label: "A1",
      cartesian: [5, 5, 5],
      planeOffset: [0, 0, 0],
      boundaryImages: [],
      color: "#e63946",
      radius: 2.5,
    },
  ],
};

// Parsed through the schema rather than written out in full: every key this
// fixture does not mention gets its default, so a setting added later cannot
// arrive here as `undefined` and become NaN in the first arithmetic that
// touches it. A misspelled key throws rather than being ignored.
const settings = SettingsSchema.parse({
  repeat: { a: { count: 2, mode: "positive" }, b: { count: 1, mode: "both" }, c: { count: 1, mode: "both" } },
  periodicOpacity: 0.4,
  guestOpacity: 0.8,
  periodicGuestOpacity: 0.5,
  showUnitCell: true,
  completeBondsAcrossFaces: false,
  showCavities: true,
  cavityProbeRadius: 0,
  cavityTopK: 0,
  cavityOpacity: 0.3,
  cavityBorderMode: "rim",
  cavityBorderOpacity: 0.9,
  cavityBorderWidth: 0.1,
  showBoundaryCavityImages: false,
  showPeriodicCavities: false,
  labelPeriodicCavities: false,
  saturation: 1,
  atomRadii: "covalent",
  atomScale: 0.31,
  stickRadius: 0.13,
  // Both halves following the scene, which is how a viewer opens. The numbers
  // each would depart to are carried and must not be the ones that travel.
  frameworkStyleOverride: false,
  frameworkAtomRadii: "vdw",
  frameworkAtomScale: 0.44,
  frameworkStickRadius: 0.22,
  guestStyleOverride: false,
  guestAtomRadii: "vdw",
  guestAtomScale: 0.27,
  guestStickRadius: 0.11,
});

const panel = { document, settings, overrides: {}, poses: {}, fileName: "scene" };
startBuiltIn(onlyRuntime());
const drawing = drawingRequest(panel);

check("every drawn cell travels", drawing.cells.length === 2, `${drawing.cells.length}`);
check(
  "the cell under study is solid and its neighbour fades",
  drawing.cells[0].alpha === 1 && drawing.cells[1].alpha === 0.4,
);
// A guest fades apart from the framework it sits in, and fades again with the
// cell it stands in, so the two opacities cannot be one number.
check(
  "guests carry their own opacity per cell",
  drawing.cells[0].guestAlpha === 0.8 && Math.abs(drawing.cells[1].guestAlpha - 0.4) < 1e-9,
);
check(
  "a marker goes with its colour, centre and opacity",
  drawing.markers.length === 1 &&
    drawing.markers[0].label === "A1" &&
    drawing.markers[0].color === "#e63946" &&
    drawing.markers[0].alpha === 0.3 &&
    drawing.markers[0].radius === 2.5,
);
check(
  "hiding the border does not change the marker's measured export envelope",
  drawingRequest({ ...panel, settings: { ...settings, cavityBorderMode: "none" } }).markers[0].radius === 2.5,
);
check("the lattice box and the cross bonds are reported", drawing.showUnitCell && !drawing.completeBondsAcrossFaces);
// The request carries six numbers and the panel carries eleven, because either
// half of the scene may be drawn from sizes of its own. Which six travel is
// decided here, in the page that drew the picture -- a model built at the far
// end from the wrong six is a model that disagrees with the screen it was taken
// from, silently.
check(
  "the sizes the sliders were left at go with it",
  drawing.atomScale === 0.31 &&
    drawing.guestAtomScale === 0.31 &&
    drawing.stickRadius === 0.13 &&
    drawing.guestStickRadius === 0.13,
  `${drawing.atomScale}/${drawing.guestAtomScale} · ${drawing.stickRadius}/${drawing.guestStickRadius}`,
);

// The scale alone does not say how large an atom was drawn: it is a fraction of
// whichever table the panel was on, and the two differ by more than a factor of
// four across the periodic table. A request carrying one without the other
// describes no picture at all.
check(
  "and so does the table those sizes are fractions of",
  drawing.atomRadii === "covalent" && drawing.guestAtomRadii === "covalent",
  `${drawing.atomRadii} / ${drawing.guestAtomRadii}`,
);
check(
  "a half drawn at sizes of its own sends those, and only for that half",
  (() => {
    const departed = drawingRequest({
      ...panel,
      settings: { ...settings, guestStyleOverride: true },
    });
    return (
      departed.guestAtomRadii === "vdw" &&
      departed.guestAtomScale === 0.27 &&
      departed.guestStickRadius === 0.11 &&
      departed.atomRadii === "covalent" &&
      departed.atomScale === 0.31 &&
      departed.stickRadius === 0.13
    );
  })(),
);
// The palette used to be read off the renderer, so a page where the library had
// not loaded sent none at all and left Python to colour from its own table. It
// is cavitas's own table now, pinned on both sides by `tests/test_element_colors.py`,
// so what travels is the palette itself with the page's filter over it — and
// what has to be checked is that it is *that* table and not a page of grey.
check(
  "the palette that travels is the one both sides are pinned to",
  drawing.colors.C === "#909090" && drawing.colors.O === "#ff0d0d",
  JSON.stringify(drawing.colors),
);
check(
  "a hidden cavity draws no marker",
  drawingRequest({ ...panel, overrides: { A1: { hidden: true } } }).markers.length === 0,
);
check(
  "cavities turned off draw no markers",
  drawingRequest({ ...panel, settings: { ...settings, showCavities: false } }).markers.length === 0,
);

const model = exportRequest("model", "glb", panel);
const structure = exportRequest("structure", "cif", panel);
check("a model request carries the drawing", Boolean(model.scene) && model.format === "glb");
// A structure is the structure: what was drawn has nothing to say about it.
check("a structure request does not", structure.scene === undefined && structure.kind === "structure");
check("both are versioned and identified", model.version === PANEL_EXPORT_VERSION && Boolean(model.id));
check("two requests are told apart", model.id !== structure.id);

const partsSnippet = settingsSnippet(settings, settings, {
  parts: [{
    name: "co2",
    sites: [0, 1],
    edge: null,
    style: { periodicOpacity: 0, fog: 0, atomRadii: "vdw", stickRadius: 0.08 },
  }],
});
check("the Python snippet keeps an explicit zero part override", partsSnippet.includes('"periodic_opacity": 0'));
check("the Python snippet keeps a part fog override", partsSnippet.includes('"fog": 0'));
check("the Python snippet writes the part membership", partsSnippet.includes('"sites": (0, 1)'));
check("the Python snippet writes the edge opt-out", partsSnippet.includes('"edge": False'));
