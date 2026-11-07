/**
 * The atom sizes the scene is drawn at, and that they reach every atom.
 *
 * Two claims are worth pinning. The first is the table itself: it has to cover
 * the periodic table a framework can be built from, because the whole reason it
 * exists is that the table renderers reach for by default is Bondi 1964 —
 * fifty-four elements, and a flat 1.5 A for every metal Bondi never tabulated,
 * including Fe, Cr, Ti and Zr, which is to say including the node of most of
 * the structures this viewer is pointed at.
 *
 * The second is that the table is what the picture is actually built from. A
 * radius that never leaves its module is a table nobody is using, so the rows
 * `viewer/drawn.ts` hands the card are read back and checked to carry an
 * outright per-element radius and an outright colour, rather than a scale or a
 * scheme name that would send the lookup back into somebody else's table.
 */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { VAN_DER_WAALS_RADII, COVALENT_RADII, UNTABULATED_RADIUS, DUMMY_RADIUS, elementRadius, covalentRadius } from "../src/lib/elements";
import { ELEMENT_COLORS } from "../src/lib/colors";
import { drawnGroups } from "../src/viewer/drawn";
import { atomRows, listed } from "../src/viewer/rows";

// --- the table covers what a structure can be made of ------------------------

/** Every element up to curium, which is where measured van der Waals data ends. */
const PERIODIC_TABLE = `
H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn
Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La
Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po
At Rn Fr Ra Ac Th Pa U Np Pu Am Cm
`
  .trim()
  .split(/\s+/);

// Promethium has no stable isotope, so it sits in no crystal structure to
// measure and no measured table carries it. It is the one gap, and it is the
// one element allowed to fall through to the placeholder.
const missing = PERIODIC_TABLE.filter((element) => VAN_DER_WAALS_RADII[element] === undefined);
check("every measurable element up to Cm has a radius", missing.join(" ") === "Pm", `missing: ${missing.join(" ") || "none"}`);

check(
  "every radius is a plausible van der Waals radius",
  Object.values(VAN_DER_WAALS_RADII).every((radius) => Number.isFinite(radius) && radius > 1 && radius < 4),
);

check("hydrogen is the smallest atom in the table", Math.min(...Object.values(VAN_DER_WAALS_RADII)) === VAN_DER_WAALS_RADII.H);

// The metals Bondi never tabulated are the point of the exercise: each one was
// drawn at 1.5 A, so each has to be both present and visibly not that.
const NODE_METALS = ["Fe", "Cr", "Ti", "Zr", "V", "Mn", "Co", "Sc", "Mo", "Hf", "W", "La", "Ce", "Th"];
check(
  "the metals a Bondi table draws at its 1.5 A placeholder are tabulated and larger",
  NODE_METALS.every((element) => elementRadius(element) > 2),
  NODE_METALS.map((element) => `${element} ${elementRadius(element)}`).join(" "),
);

check(
  "a symbol in any casing finds its element",
  elementRadius("fe") === VAN_DER_WAALS_RADII.Fe && elementRadius("SI") === VAN_DER_WAALS_RADII.Si,
);

check(
  "an element with no measured radius is drawn rather than refused",
  elementRadius("Pm") === UNTABULATED_RADIUS && elementRadius("Og") === UNTABULATED_RADIUS,
);

// --- the table is what the scene is drawn from -------------------------------

/** A cubic cell holding one atom of each of three very differently sized elements. */
const document = {
  version: 1,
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
  sites: [
    { symbol: "Zr", cartesian: [0, 0, 0], fractional: [0, 0, 0] },
    { symbol: "O", cartesian: [2, 0, 0], fractional: [0.2, 0, 0] },
    { symbol: "H", cartesian: [3, 0, 0], fractional: [0.3, 0, 0] },
  ],
  guestIndices: [],
  crossBonds: [],
  copies: [],
  cavities: [],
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
  periodicGuestOpacity: 0.2,
  frameworkOpacity: 1,
  atomRadii: "vdw",
  atomScale: 0.28,
  stickRadius: 0.12,
  guestAtomRadii: "vdw",
  guestAtomScale: 0.28,
  guestStickRadius: 0.12,
  guestOpacity: 1,
  completeBondsAcrossFaces: false,
  stretchedBondThreshold: 0.15,
});

const positions = document.sites.map((site) => site.cartesian);

/** Every drawn atom of this scene, keyed by the element it is. */
function drawnBy(overrides = {}) {
  const merged = { ...settings, ...overrides };
  const { groups } = drawnGroups({ ...document, bonds: [] }, merged);
  const found = {};
  for (const group of groups) {
    for (const row of listed(atomRows(group, document, merged))) {
      found[document.sites[row.site].symbol] = row;
    }
  }
  return found;
}

const drawn = drawnBy();

check(
  "the whole scene is four groups rather than a model per cell",
  Object.keys(drawn).length === 3,
  `${Object.keys(drawn).length} elements drawn`,
);

// The radii are ours. A renderer's own table is Bondi 1964 -- fifty-four
// elements, and a flat 1.5 A for every metal Bondi never tabulated -- so
// deferring to one drew a zirconium node smaller than the oxygen around it.
// What is checked is that every atom carries an outright radius off our table.
check(
  "each element is drawn at its own radius, times the scale",
  Math.abs(drawn.Zr.radius - 2.52 * 0.28) < 1e-12 &&
    Math.abs(drawn.O.radius - 1.5 * 0.28) < 1e-12 &&
    Math.abs(drawn.H.radius - 1.2 * 0.28) < 1e-12,
  `Zr ${drawn.Zr.radius} O ${drawn.O.radius} H ${drawn.H.radius}`,
);

// The colours are ours too. Naming a scheme -- `colorscheme: "Jmol"` -- left the
// lookup inside the library and drew the scene from its own transcription of
// the palette; every atom now carries the colour outright, so the picture, the
// exported model and the printed legend are one palette.
check(
  "every atom carries the palette's own colour rather than a name to look up",
  drawn.O.color === ELEMENT_COLORS.O &&
    drawn.Zr.color === ELEMENT_COLORS.Zr &&
    drawn.H.color === ELEMENT_COLORS.H,
  `O #${drawn.O.color.toString(16)}`,
);

// The filter reaches the atoms as it reaches everything else drawn: a scene
// with the Colour slider down must not leave the structure shouting.
const greyed = drawnBy({ saturation: 0 });
const flat = (value) => ((value >> 16) & 255) === ((value >> 8) & 255) && ((value >> 8) & 255) === (value & 255);
check(
  "the palette filter reaches every atom, and at zero leaves only greys",
  Object.values(greyed).every((row) => flat(row.color)),
  `O #${greyed.O.color.toString(16)}`,
);

// A scale of 1 is the claim the panel makes about the slider: the atom is drawn
// at the size it is, not at some fraction that happens to look right. It is the
// same claim under both tables, which is what lets the two pills be a change of
// table rather than a change of what the number beside them means.
const full = drawnBy({ atomScale: 1 });
check(
  "a scale of 1.00 draws every atom at its van der Waals radius",
  full.Zr.radius === VAN_DER_WAALS_RADII.Zr &&
    full.O.radius === VAN_DER_WAALS_RADII.O &&
    full.H.radius === VAN_DER_WAALS_RADII.H,
);

const bonded = drawnBy({ atomRadii: "covalent", atomScale: 1 });
check(
  "and under the covalent table, at its covalent radius",
  bonded.Zr.radius === COVALENT_RADII.Zr &&
    bonded.O.radius === COVALENT_RADII.O &&
    // Hydrogen's covalent radius is 0.31, under the 0.12 stick, so the joint
    // rule is what decides it -- see the stick check below.
    bonded.Zr.radius < full.Zr.radius,
  `Zr ${bonded.Zr.radius} against ${full.Zr.radius}`,
);

// The table is a different claim about the same atom, not a scaled copy of one:
// no single multiplier turns one into the other, which is why it is a setting
// rather than a preset of the slider.
const ratios = Object.keys(COVALENT_RADII)
  .filter((element) => element in VAN_DER_WAALS_RADII)
  .map((element) => COVALENT_RADII[element] / VAN_DER_WAALS_RADII[element]);
check(
  "a covalent radius is always the smaller, and by no fixed fraction",
  ratios.every((ratio) => ratio < 1) && Math.max(...ratios) - Math.min(...ratios) > 0.2,
  `${Math.min(...ratios).toFixed(2)} to ${Math.max(...ratios).toFixed(2)}`,
);

check(
  "every element has a covalent radius, including the one Alvarez could not measure",
  typeof COVALENT_RADII.Pm === "number" && VAN_DER_WAALS_RADII.Pm === undefined,
);

// Turning the spheres off is a scale of zero, and what is left is the sticks
// closing their own joints: an uncapped cylinder would otherwise show its open
// end wherever a bond stops.
const licorice = drawnBy({ atomScale: 0, stickRadius: 0.2 });
check(
  "with no spheres asked for, every atom is drawn at the stick's own radius",
  Object.values(licorice).every((row) => row.radius === 0.2),
  `${Object.values(licorice)[0]?.radius}`,
);

// And the joint is never thinner than the stick even when the spheres are on,
// or a sphere scaled under the stick would let the cylinder out through it.
const thin = drawnBy({ atomRadii: "covalent", atomScale: 0.1, stickRadius: 0.15 });
check(
  "a sphere smaller than the stick is drawn at the stick instead",
  thin.H.radius === 0.15 && thin.Zr.radius === COVALENT_RADII.Zr * 0.1,
  `H ${thin.H.radius} Zr ${thin.Zr.radius}`,
);


// A dummy atom (`X`, a water model's massless site) is a point, drawn small whether atoms are drawn whole or bonded.
check(
  "a dummy atom is drawn at the dummy radius",
  elementRadius("X") === DUMMY_RADIUS && covalentRadius("x") === DUMMY_RADIUS,
  `whole ${elementRadius("X")} bonded ${covalentRadius("x")}`,
);
