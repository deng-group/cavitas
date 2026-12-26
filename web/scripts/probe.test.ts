/**
 * The probe: which cavities the picture draws, over the answer it already has.
 *
 * A cavity's free radius is the radius of the largest sphere that sits at its
 * centre without crossing a van der Waals surface, so a floor on it is a probe
 * that has to fit -- 1.65 A for a CO2, whose kinetic diameter is 3.30. The
 * search applies the same test as `min_radius`, and applies it before it merges
 * candidates by separation and in order of decreasing radius, so reading it off
 * a finished answer leaves exactly the cavities a search at that floor would
 * have reported. The geometry is not paid for twice, and no cavity moves,
 * changes size or is renamed while the slider does.
 */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { admitted, admitsProbe } from "../src/features/cavity/marks";
import { drawnMarkers } from "./cavity-parts";
import { drawnCells } from "../src/lib/cells";

const cavities = [
  { index: 0, label: "A1", group: "A", family: 0, sizeGroup: 0, radius: 2.4, diameter: 4.8 },
  { index: 1, label: "B1", group: "B", family: 1, sizeGroup: 1, radius: 1.65, diameter: 3.3 },
  { index: 2, label: "C1", group: "C", family: 2, sizeGroup: 2, radius: 0.9, diameter: 1.8 },
].map((cavity) => ({
  ...cavity,
  fractional: [0.5, 0.5, 0.5],
  cartesian: [5, 5, 5],
  planeOffset: [0, 0, 0],
  boundaryImages: [],
  color: "#888888",
  occupied: false,
}));

const document = {
  version: 4,
  title: "",
  lattice: {
    matrix: [
      [10, 0, 0],
      [0, 10, 0],
      [0, 0, 10],
    ],
    inverse: [
      [0.1, 0, 0],
      [0, 0.1, 0],
      [0, 0, 0.1],
    ],
    lengths: [10, 10, 10],
    angles: [90, 90, 90],
    volume: 1000,
  },
  sites: [],
  guestIndices: [],
  bonds: [],
  crossBonds: [],
  copies: [],
  cavities,
  search: {
    probeRadius: 0.3,
    everyMaximum: true,
    minSeparation: 2,
    guest: null,
    topK: null,
    backend: "native",
    sha256: "0".repeat(64),
  },
  guests: [],
  repeat: {},
  style: {},
};

// Parsed through the schema rather than written out in full: every key this
// fixture does not mention gets its default, so a setting added later cannot
// arrive here as `undefined` and become NaN in the first arithmetic that
// touches it. A misspelled key throws rather than being ignored.
const settings = SettingsSchema.parse({
  saturation: 1,
  repeat: {
    a: { count: 1, mode: "both" },
    b: { count: 1, mode: "both" },
    c: { count: 1, mode: "both" },
  },
  periodicOpacity: 0.5,
  showCavities: true,
  cavityProbeRadius: 0,
  cavityTopK: 0,
  cavityOpacity: 0.5,
  cavityBorderMode: "rim",
  cavityBorderWidth: 0.08,
  cavityBorderOpacity: 0,
  cavityBlend: false,
  labelCavities: false,
  cavityLabelOpacity: 1,
  labelsInFront: false,
  labelPeriodicCavities: false,
  showPeriodicCavities: true,
  showBoundaryCavityImages: true,
  periodicCavityOpacity: null,
  periodicCavityBorderWidth: null,
  periodicCavityBorderOpacity: null,
  showPolyhedra: false,
});

const at = (radius) => ({ ...settings, cavityProbeRadius: radius });

check(
  "every cavity is drawn when nothing is asked to fit",
  admitted(cavities, settings).length === 3,
);

check(
  "a CO2 probe leaves the cavities that admit one",
  JSON.stringify(admitted(cavities, at(1.65)).map((cavity) => cavity.label)) ===
    JSON.stringify(["A1", "B1"]),
  "1.65 A",
);

check(
  "the test is on the free radius and is inclusive at the floor",
  admitsProbe(cavities[1], at(1.65)) && !admitsProbe(cavities[1], at(1.66)),
);

const kept = admitted(cavities, at(1.65));
check(
  "a cavity that survives keeps its radius, its place and its label",
  kept[0] === cavities[0] && kept[1] === cavities[1],
);

const markers = (used, overrides = {}) => {
  const cells = drawnCells(document.lattice, used.repeat, used.periodicOpacity);
  return [...new Set(drawnMarkers(document, used, overrides, cells).map((one) => one.label))].sort();
};

const drawn = markers(at(1.65));
check(
  "the markers follow it, so the picture and the list hold the same cavities",
  JSON.stringify(drawn) === JSON.stringify(["A1", "B1"]),
  drawn.join(" "),
);

// The count is the floor's other half, and it is one filter in two places: the
// list says "2 of 3" and the picture has to be drawing those two. A count that
// reached the list alone would leave the scene drawing cavities no longer in
// it, under a control whose own words are "draw only the k largest".
const few = { ...settings, cavityTopK: 2 };
const keptByCount = admitted(cavities, few).map((cavity) => cavity.label);
check(
  "the count keeps the largest few of what cleared the floor",
  JSON.stringify(keptByCount) === JSON.stringify(["A1", "B1"]),
  keptByCount.join(" "),
);
const drawnByCount = markers(few);
check(
  "and the markers keep the same few, so the picture and the list agree",
  JSON.stringify(drawnByCount) === JSON.stringify(["A1", "B1"]),
  drawnByCount.join(" "),
);

// The two compose rather than override: the count is taken over what cleared
// the floor, so asking for two of a single survivor still draws that one.
const narrow = { ...at(1.65), cavityTopK: 1 };
const drawnNarrow = markers(narrow);
check(
  "the floor and the count compose in the picture as they do in the list",
  JSON.stringify(admitted(cavities, narrow).map((one) => one.label)) ===
    JSON.stringify(["A1"]) && JSON.stringify(drawnNarrow) === JSON.stringify(["A1"]),
  drawnNarrow.join(" "),
);

// A count nobody set, or one that cannot be read, is not a count of zero. This
// is the shape of three bugs already: a settings key absent from a caller's
// object arrives as `undefined`, and arithmetic on it yields NaN, which fails
// every comparison silently rather than loudly. The filter has to read that as
// "keep everything", because the alternative it used to choose was "keep
// nothing" -- a scene that draws no cavities at all and says nothing about why.
for (const unusable of [undefined, NaN, null]) {
  const kept = admitted(cavities, { ...settings, cavityTopK: unusable });
  check(
    `a count of ${String(unusable)} keeps every cavity rather than none`,
    kept.length === 3,
    `${kept.length} of 3`,
  );
}

// Ranking is by size, but what survives keeps the order it arrived in, because
// that order is the labelling.
const ranked = admitted(cavities, { ...settings, cavityTopK: 2 }).map((one) => one.label);
check(
  "what survives the count is still in the order it was labelled in",
  JSON.stringify(ranked) === JSON.stringify(["A1", "B1"]),
  ranked.join(" "),
);

check(
  "an override that hides a cavity still hides it under any probe",
  JSON.stringify(markers(settings, { A1: { hidden: true } })) === JSON.stringify(["B1", "C1"]),
);

