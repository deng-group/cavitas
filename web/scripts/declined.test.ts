/**
 * The contacts the bonding rule declined, and that the picture now admits to.
 *
 * A cutoff is a cliff: a metal-oxygen pair 11 mA past it is drawn as nothing at
 * all, exactly like a pair that was never near each other, and the octahedron
 * that lost an arm reads as a square pyramid somebody meant to draw. Python
 * sends the pairs that came within a band of their own cutoff and the frame
 * layer dashes them -- thinner than a stick and in grey, because a declined
 * contact is not a bond and must never be counted as one.
 */

import { frameRows, declinedBy, declinedShown, describePolyhedraRule as describeRule } from "../src/viewer/shapes";
import { polyhedraOf } from "../src/document/polyhedra";
import { check } from "./harness";
import { drawnCells } from "../src/lib/cells";
import { DEFAULT_SETTINGS } from "../src/state/defaults";

const lattice = {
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
};

/** A nickel, the oxygen it just failed to reach, and one further off. */
const document = {
  version: 5,
  title: "",
  lattice,
  sites: [
    { symbol: "Ni", cartesian: [0, 0, 0], fractional: [0, 0, 0] },
    { symbol: "O", cartesian: [2.481, 0, 0], fractional: [0.2481, 0, 0] },
    { symbol: "C", cartesian: [0, 2.949, 0], fractional: [0, 0.2949, 0] },
  ],
  guestIndices: [],
  bonds: [],
  crossBonds: [],
  declined: [
    { start: 0, end: 1, length: 2.481, cutoff: 2.47 },
    { start: 0, end: 2, length: 2.949, cutoff: 2.6 },
  ],
  declinedEnvelope: 0.25,
  copies: [],
  cavities: [],
  guests: [],
};

const positions = document.sites.map((site) => site.cartesian);
const one = { count: 1, mode: "both" };
const settings = { ...DEFAULT_SETTINGS, showUnitCell: false, completeBondsAcrossFaces: false };

/** The sticks the frame layer draws, which is the dashes and nothing else here. */
function frame(overrides = {}, repeat = { a: one, b: one, c: one }) {
  const merged = { ...settings, ...overrides, repeat };
  const cells = drawnCells(lattice, repeat, merged.periodicOpacity);
  return frameRows(document, merged, cells, positions).sticks;
}

const near = document.declined[0];
const far = document.declined[1];
check(
  "how far past its cutoff a contact fell is read off the contact",
  Math.abs(declinedBy(near) - 0.00445) < 1e-4 && Math.abs(declinedBy(far) - 0.1342) < 1e-3,
  `${(declinedBy(near) * 100).toFixed(2)}% and ${(declinedBy(far) * 100).toFixed(1)}%`,
);

check(
  "the default band holds the near miss and leaves the far one out",
  declinedShown(document, settings).length === 1 &&
    declinedShown(document, settings)[0].end === 1,
);
check(
  "widening the band to the envelope admits the rest",
  declinedShown(document, { ...settings, declinedBondThreshold: 0.25 }).length === 2,
);
check("the toggle silences the layer", declinedShown(document, { ...settings, showDeclinedBonds: false }).length === 0);

const dashes = frame();
check("a declined contact is drawn as a run of dashes", dashes.length > 3, `${dashes.length} dashes`);
check(
  "the dashes are thinner than a stick, so one cannot be read as a bond",
  dashes.every((dash) => dash.radius < settings.stickRadius),
  `${dashes[0]?.radius} against ${settings.stickRadius}`,
);
check(
  "they are grey rather than an element colour",
  dashes.every((dash) => dash.color === "#aeb4bd"),
);
// A dash is cut out of the span between the two sites, so the run reaching the
// far atom is the last fraction landing at or inside 1. It follows the atoms
// while a sequence plays, which world coordinates baked once would not.
const reach = Math.max(...dashes.map((dash) => dash.to));
check(
  "the run stops at the atom it was declined against",
  reach <= 1 + 1e-9 && reach > 0.8,
  `reaches ${reach.toFixed(3)} of the span`,
);
check(
  "every dash names the two sites it measures between, rather than two points",
  dashes.every((dash) => dash.start === 0 && dash.end === 1),
);
check("nothing is drawn with the layer off", frame({ showDeclinedBonds: false }).length === 0);
check(
  "a contact past the band is not drawn either",
  frame({ declinedBondThreshold: 0.001 }).length === 0,
);

/** The same contact once per drawn cell, exactly as a bond between cells is. */
const repeated = frame({ periodicOpacity: 0.5 }, { a: { count: 2, mode: "positive" }, b: one, c: one });
check(
  "the contact is dashed in every cell that draws both its atoms",
  repeated.length === 2 * dashes.length,
  `${repeated.length} against ${dashes.length}`,
);
// A faded dash is translucent, and a translucent thing that primes the depth
// buffer deletes the translucent things behind it -- the coordination hull this
// contact is pointing at, and every cavity marker it crosses. The strength is
// what the drawing side keys that off.
check(
  "a faded copy carries a strength below one, which is what gives up depth writing",
  new Set(repeated.map((dash) => dash.opacity)).size === 2 &&
    repeated.some((dash) => dash.opacity < 1),
);

/** A contact around a face has nothing to reach when the far cell is not drawn. */
const crossing = {
  ...document,
  declined: [{ start: 0, end: 1, length: 2.481, cutoff: 2.47, image: [1, 0, 0] }],
};
const held = frameRows(
  crossing,
  { ...settings, repeat: { a: one, b: one, c: one } },
  drawnCells(lattice, { a: one, b: one, c: one }, 0.5),
  positions,
);
check("a contact into a cell nobody draws is not dashed into nothing", held.sticks.length === 0);

// --- and what a solid built from one of them admits to -----------------------

const describePolyhedraRule = (records: object[]) => describeRule(polyhedraOf({ polyhedra: records as never }));

// A cutoff is a cliff in the other direction too: a coordination polyhedron
// built only from bonds silently loses a corner when a pair lands a hair
// outside, and draws an octahedron as a wedge. Admitting the near miss fixes
// the picture and weakens the claim, so the panel states the trade rather than
// leaving two equally plausible-looking solids indistinguishable.

check(
  "a solid built from bonds alone says nothing, because it admitted nothing",
  describePolyhedraRule([{ rule: "bonds", bonded: 6, declined: 0 }]) === "",
);

check(
  "a scene written before the rule existed says nothing either",
  describePolyhedraRule([{ site: 0, symbol: "Al", vertices: [], faces: [] }]) === "",
);

check(
  "a contacts solid that happened to admit nothing says nothing",
  describePolyhedraRule([{ rule: "contacts", bonded: 6, declined: 0 }]) === "",
);

{
  const said = describePolyhedraRule([
    { rule: "contacts", bonded: 5, declined: 1 },
    { rule: "contacts", bonded: 6, declined: 0 },
    { rule: "contacts", bonded: 4, declined: 2 },
  ]);
  check(
    "a solid that admitted a declined contact counts the corners and the nodes",
    said.includes("3 corners on 2 nodes"),
    said,
  );
  check(
    "and says a declined contact is never promoted to a stick",
    said.includes("corner and never a stick"),
  );
}

check(
  "the nearest rule says outright that it is not about bonding",
  describePolyhedraRule([{ rule: "nearest", bonded: 0, declined: 6 }]).includes(
    "nothing about what is bonded",
  ),
);
