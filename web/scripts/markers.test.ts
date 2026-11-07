/**
 * Whether a cavity marker hides what stands behind it, and what it is drawn as.
 *
 * A marker that primes the depth buffer deletes every translucent thing behind
 * it — the coordination polyhedra included, whose walls are exactly what a
 * marker sits inside. Drawing the hulls used to force the markers to blend for
 * that reason, which left the panel's own toggle doing nothing while they were
 * up. It is one setting either way, so it is the toggle that decides and
 * nothing else; what is checked here is that nothing else creeps back in.
 *
 * The shells a marker is drawn as are checked here too. They used to be
 * observed by standing a fake renderer up and recording what was handed to it;
 * `markerShells` returns them outright, so the rule is read where it is made.
 */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { markerShells, markersBlend, markersFor } from "../src/viewer/shapes";

check("a marker hides the marker behind it by default", !markersBlend({ cavityBlend: false }));
check("the blend toggle is honoured", markersBlend({ cavityBlend: true }));

const cavity = {
  index: 0,
  label: "A1",
  radius: 2.5,
  cartesian: [0, 0, 0],
  planeOffset: [0, 0, 0],
  boundaryImages: [],
  color: "#e63946",
};
// Parsed through the schema rather than written out in full: every key this
// fixture does not mention gets its default, so a setting added later cannot
// arrive here as `undefined` and become NaN in the first arithmetic that
// touches it. A misspelled key throws rather than being ignored.
const settings = SettingsSchema.parse({
  showCavities: true,
  cavityProbeRadius: 0,
  cavityOpacity: 0,
  cavityStyle: "solid",
  cavityBorderMode: "rim",
  cavityBorderWidth: 0.1,
  cavityBorderOpacity: 1,
  cavityBlend: false,
  labelCavities: false,
  cavityLabelOpacity: 1,
  labelsInFront: false,
  labelPeriodicCavities: false,
  saturation: 1,
  showPeriodicCavities: false,
  showBoundaryCavityImages: false,
  periodicCavityOpacity: null,
  periodicCavityBorderWidth: null,
  periodicCavityBorderOpacity: null,
  periodicOpacity: 0.5,
});
const scene = {
  cavities: [cavity],
  lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]] },
};
const cells = [{ index: [0, 0, 0], offset: [0, 0, 0], central: true, opacity: 1 }];

/** The spheres one cavity is drawn as, under the settings given. */
function shells(overrides = {}) {
  const merged = { ...settings, ...overrides };
  return markerShells(markersFor(cavity, scene, merged, undefined, cells), merged);
}

// Every style's border is the same hairline on the marker's own sphere, so a
// zero fill leaves the outline and nothing else, and a border never makes a
// cavity look wider than it measured.
const rimmed = shells({ cavityStyle: "solid" });
check(
  "zero fill still draws a pure outline",
  rimmed.length === 2 &&
    rimmed.some((shell) => shell.rim && shell.opacity === 1) &&
    rimmed.some((shell) => !shell.rim && shell.opacity === 0),
  rimmed.map((shell) => `${shell.rim ? "rim" : "fill"}@${shell.opacity}`).join(" "),
);
check(
  "the outline stands on the marker's own radius, never outside it",
  rimmed[1].rim && rimmed[1].radius === 2.5 && rimmed[0].radius === 2.5,
);

const plain = shells({ cavityOpacity: 0.5, cavityBorderMode: "none", cavityStyle: "solid" });
check(
  "no border draws a depth mask and a full-radius fill, and nothing else",
  plain.length === 2 && plain[0].mask && !plain[1].rim && plain[1].radius === 2.5,
  plain.map((shell) => `${shell.mask ? "mask" : "fill"}@${shell.radius}`).join(" "),
);

// The outline is a band the marker paints on its own surface, so blending it
// costs nothing and it survives where the old back-face rim could not. Whether
// the mask is drawn is the drawing layer's business -- it is dropped there while
// markers blend, because compounding is the whole of that reading.
const blended = shells({ cavityOpacity: 0.5, cavityBlend: true, cavityStyle: "solid" });
check(
  "a blended marker keeps its outline",
  blended.length === 3 && blended[2].rim && blended[2].radius === 2.5,
  blended.map((shell) => `${shell.mask ? "mask" : shell.rim ? "rim" : "fill"}`).join(" "),
);

// A blurred marker is a cloud rather than a body: a Gaussian fill and a
// hairline border on the same sphere -- never the back faces of a wider one,
// which is what a solid marker's rim was. It writes no depth mask at all,
// because a wash that has faded to nothing by its own edge cannot hide the
// void behind it along that edge without cutting it for no visible reason.
const blurred = shells({ cavityOpacity: 0.5, cavityStyle: "blur", cavityBorderMode: "none" });
check(
  "a blurred marker draws a Gaussian fill and masks nothing",
  blurred.length === 1 && !blurred[0].mask && blurred[0].profile === 1 && blurred[0].radius === 2.5,
  blurred.map((shell) => `${shell.mask ? "mask" : shell.rim ? "rim" : "fill"}@${shell.radius}`).join(" "),
);
// The mask is what a void in front does to a void behind, so it is there
// whether or not this marker has a border of its own to protect.
const bordered = shells({ cavityOpacity: 0.5, cavityStyle: "blur", cavityBorderMode: "rim" });
check(
  "a blurred border is a hairline on the marker's own sphere, in its own colour",
  bordered.length === 2 &&
    bordered[1].rim &&
    bordered[1].profile === 2 &&
    bordered[1].radius === 2.5 &&
    bordered[1].color === bordered[0].color,
  bordered.map((shell) => `${shell.mask ? "mask" : shell.rim ? "rim" : "fill"}@${shell.radius}`).join(" "),
);
const solid = shells({ cavityOpacity: 0.5, cavityBorderMode: "none" });
check("solid is not blurred", solid.length === 2 && solid[1].profile === 0);

// Acrylic and mica are the same marker as blur with a different disc: the mask
// and the hairline are theirs too, and mica's fill is the grey its own colour
// weighs rather than the colour itself.
const acrylic = shells({ cavityOpacity: 0.5, cavityStyle: "acrylic" });
check("acrylic masks what is behind it, and is an even grained fill",
  acrylic.length === 3 && acrylic[0].mask && acrylic[1].profile === 3 && acrylic[2].profile === 2,
  acrylic.map((shell) => shell.profile).join(" "));
import { sanitizedSettings } from "../src/settings/remember";
check("unknown marker styles cannot enter saved settings",
  sanitizedSettings({ cavityStyle: "mica" }).cavityStyle === undefined);
check("a saved blur style survives reopening",
  sanitizedSettings({ cavityStyle: "blur" }).cavityStyle === "blur");
check("unknown border settings are discarded",
  sanitizedSettings({ cavityBorderMode: "gap" }).cavityBorderMode === undefined);
check("unknown border modes cannot enter saved settings",
  sanitizedSettings({ cavityBorderMode: "unknown" }).cavityBorderMode === undefined);
import { DEFAULT_SETTINGS, resolveSettings } from "../src/state/defaults";
const remembered = { enabled: true, shared: { settings: {} }, snapshot: null };
const initial = (style) => resolveSettings({ style }, remembered);
check("new markers carry a border, which is where a marker that fades out ends",
  DEFAULT_SETTINGS.cavityBorderMode === "rim" && DEFAULT_SETTINGS.cavityBorderOpacity === 0.65);
check("legacy opacity-only calls still enable an outline",
  initial({ cavityBorderOpacity: 0.4 }).cavityBorderMode === "rim");
check("an explicit None overrides a nonzero opacity",
  initial({ cavityBorderMode: "none", cavityBorderOpacity: 0.4 }).cavityBorderMode === "none");
check("unknown document border modes do not override defaults",
  initial({ cavityBorderMode: "gap" }).cavityBorderMode === DEFAULT_SETTINGS.cavityBorderMode);
check("an explicitly invisible outline remains editable",
  initial({ cavityBorderMode: "rim", cavityBorderOpacity: 0 }).cavityBorderMode === "rim");
// The one the change is for: the hulls no longer speak for the markers, so the
// toggle reads the same with the solids up as with them down.
check(
  "drawn polyhedra do not overrule the toggle",
  !markersBlend({ cavityBlend: false, showPolyhedra: true }) &&
    markersBlend({ cavityBlend: true, showPolyhedra: true }),
);
