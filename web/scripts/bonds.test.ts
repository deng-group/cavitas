/**
 * The bonds the picture draws are the bonds Python perceived.
 *
 * A renderer handed a model as XYZ has no bonds to draw, so it works them out
 * from the positions alone: bonded when two atoms sit within a sum of covalent
 * radii. That is right for the organic half of a framework and short of its
 * metal half -- Ni-O reaches 2.4 A in a doped aluminium formate where the
 * criterion allows 2.1 -- so the metal drew as a bare ball inside the
 * polyhedron built from the perception that had found all six. The document
 * carries the perception and the page draws exactly that.
 *
 * The second claim is about the cell face. A framework is bonded to its own
 * image, so at a 1x1x1 repeat every bond across a face has one end in a cell
 * nothing draws, and the atom on this side was left looking unbonded. The far
 * atom is now drawn where the bond reaches, as a crystallographic viewer does.
 *
 * Both are checked against `viewer/drawn.ts`, which is where the decision is
 * made -- no renderer is stood up, because no renderer takes part in it.
 */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { drawnGroups, opaqueCenter } from "../src/viewer/drawn";

/**
 * A cell holding one long metal-oxygen bond and one bond across a face.
 *
 * The C sits against the far wall and is bonded to the H at the near one, an
 * image away: the arrangement a formate takes when a CIF folds it back into the
 * cell, and the one that used to draw as two unbonded atoms.
 */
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
  sites: [
    { symbol: "Ni", cartesian: [0, 0, 0], fractional: [0, 0, 0] },
    { symbol: "O", cartesian: [2.4, 0, 0], fractional: [0.24, 0, 0] },
    { symbol: "C", cartesian: [9.4, 5, 0], fractional: [0.94, 0.5, 0] },
    { symbol: "H", cartesian: [0.3, 5, 0], fractional: [0.03, 0.5, 0] },
  ],
  guestIndices: [],
  bonds: [{ start: 0, end: 1, length: 2.4, strain: 0.2 }],
  crossBonds: [{ start: 2, end: 3, image: [1, 0, 0], length: 0.9, strain: 0 }],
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
  atomRadii: "vdw",
  guestAtomRadii: "vdw",
  frameworkOpacity: 1,
  atomScale: 0.28,
  stickRadius: 0.12,
  guestAtomScale: 0.28,
  guestStickRadius: 0.12,
  guestOpacity: 1,
  completeBondsAcrossFaces: true,
  stretchedBondThreshold: 0.15,
});

const positions = document.sites.map((site) => site.cartesian);

/** The one group this scene has, since every atom of it is central framework. */
function only(overrides = {}) {
  const { groups } = drawnGroups(document, { ...settings, ...overrides });
  if (groups.length !== 1) throw new Error(`expected one group, got ${groups.length}`);
  return groups[0];
}

/** Which elements one entry is bonded to, named and sorted. */
function bonded(group, index) {
  const found = [];
  for (const stick of group.sticks) {
    if (stick.first === index) found.push(group.entries[stick.second].site);
    if (stick.second === index) found.push(group.entries[stick.first].site);
  }
  return found.map((site) => document.sites[site].symbol).sort().join();
}

const group = only();

check(
  "the H a face parts from its C is drawn beside it, within the tolerance, and no atom is added",
  group.entries.length === 4 && bonded(group, 2) === "H" && bonded(group, 3) === "C",
  `${group.entries.length} atoms for 4 sites`,
);
check("a 2.4 A metal-oxygen bond is drawn", bonded(group, 0) === "O" && bonded(group, 1) === "Ni");
{
  // With no tolerance the face keeps them apart, and periodic context draws the
  // far atom of the cut bond on each side: one layer, each carrying that bond.
  const { groups } = drawnGroups(document, { ...settings, window: { ...settings.window, tolerance: 0 } });
  const context = groups.find((each) => each.context)!;
  check(
    "the far atom of a bond the face cuts is drawn by periodic context, rather than the bond dropped",
    groups.reduce((sum, each) => sum + each.entries.length, 0) === 6 && context.entries.length === 2,
  );
  check(
    "a completing atom carries only the bond that brought it in",
    groups.flatMap((each) => each.sticks).length === 3,
  );
}
check(
  "every stick names two entries of its own group",
  group.sticks.every(
    (stick) =>
      group.entries[stick.first] !== undefined && group.entries[stick.second] !== undefined,
  ),
);

// A stretched pair is greyed rather than being drawn as though the length were
// ordinary, and greying it must not change what is bonded to what.
import { bondRows, listed } from "../src/viewer/rows";
const rows = listed(bondRows(group, document, settings));
const metalOxygen = rows.find((row) => row.start === 0 && row.end === 1);
check(
  "a stretched bond is drawn grey without changing coordination",
  metalOxygen?.startColor === 0x9aa0a8 && metalOxygen?.endColor === 0x9aa0a8 &&
    bonded(group, 0) === "O",
  `#${metalOxygen?.startColor.toString(16)}`,
);

// Each stick is told how large the atoms it ends in are drawn, so its quad can
// leave out the stretch they bury (`gl/stick-quad.ts`). An end drawn by another
// group, or by none, buries nothing.
import { atomRows } from "../src/viewer/rows";
const drawnRadius = (site) => listed(atomRows(group, document, settings)).find((atom) => atom.site === site)?.radius;
check(
  "a stick carries the drawn radius of the atoms it ends in",
  rows.length > 0 &&
    rows.every((row) => row.startCover === drawnRadius(row.start) && (row.endCover === 0 || row.endCover === drawnRadius(row.end))) &&
    rows.some((row) => row.endCover > 0),
);

// Bond order is display data over the same topology. The PyMOL ratios keep the
// entire bundle inside the old stick radius, so licorice atoms still cap it.
function rowsForOrder(order) {
  const ordered = {
    ...document,
    bonds: [{ ...document.bonds[0], strain: 0, order }],
    crossBonds: [],
  };
  const made = drawnGroups(ordered, { ...settings, completeBondsAcrossFaces: false }).groups[0];
  return listed(bondRows(made, ordered, settings));
}

{
  const ordered = rowsForOrder(2);
  check("a double bond is two parallel sticks", ordered.length === 2);
  check(
    "double-bond lanes use PyMOL's radius and spacing",
    ordered.every((row) => Math.abs(row.radius - settings.stickRadius / 2.5) < 1e-12) &&
      Math.abs(ordered[0].lateral + 1.5 * settings.stickRadius / 2.5) < 1e-12 &&
      Math.abs(ordered[1].lateral - 1.5 * settings.stickRadius / 2.5) < 1e-12,
  );
}

{
  const ordered = rowsForOrder(3);
  check("a triple bond is three parallel sticks", ordered.length === 3);
  check(
    "triple-bond lanes use PyMOL's radius and spacing",
    ordered.every((row) => Math.abs(row.radius - settings.stickRadius / 3.5) < 1e-12) &&
      ordered.some((row) => row.lateral === 0),
  );
}

{
  const ordered = rowsForOrder(4);
  const broken = ordered.filter((row) => row.from !== undefined);
  check("an isolated aromatic bond keeps a central stick and two broken strokes", ordered.length === 3);
  check(
    "the aromatic centre and broken strokes share PyMOL's narrow lane radius",
    ordered.every((row) => Math.abs(row.radius - settings.stickRadius / 2.5) < 1e-12),
  );
  check(
    "aromatic strokes occupy PyMOL's two bond fractions",
    JSON.stringify(broken.map((row) => [row.from, row.to])) ===
      JSON.stringify([[0.24, 0.44], [0.56, 0.76]]),
  );
  check(
    "each aromatic stroke keeps the colour of the half it belongs to",
    broken[0].startColor === broken[0].endColor && broken[1].startColor === broken[1].endColor &&
      broken[0].startColor !== broken[1].startColor,
  );
}

{
  const aromatic = {
    ...document,
    sites: document.sites.slice(0, 3),
    bonds: [
      { start: 0, end: 1, length: 2.4, strain: 0, order: 4 },
      { start: 1, end: 2, length: 1.2, strain: 0, order: 4 },
      { start: 0, end: 2, length: 1.2, strain: 0, order: 4 },
    ],
    crossBonds: [],
  };
  const made = drawnGroups(aromatic, { ...settings, completeBondsAcrossFaces: false }).groups[0];
  check(
    "an aromatic bond continued at both ends carries broken strokes on both sides",
    bondRows(made, aromatic, settings).length === 15,
  );
}

// A page built before the document carried bonds has none to draw with, and
// draws none rather than guessing at them.
const older = drawnGroups(
  { ...document, version: 2, bonds: undefined, crossBonds: [] },
  settings,
);
check(
  "a document too old to carry bonds draws none rather than inventing them",
  older.groups.every((made) => made.sticks.length === 0),
);

let missingRefused = false;
try {
  drawnGroups({ ...document, bonds: undefined }, settings);
} catch (error) {
  missingRefused = String(error).includes("bonds perceived by the page");
}
check("a version 3 or newer document without bonds is refused by name", missingRefused);

// Turning the cross-cell bonds off takes the atoms they brought with them: an
// atom drawn outside the cell with nothing attached is not a structure.
const hidden = only({ completeBondsAcrossFaces: false });
check(
  "with cross bonds off, no completing atom is drawn",
  hidden.entries.length === 4,
  `${hidden.entries.length} atoms`,
);

check(
  "completing atoms do not move the camera pivot",
  JSON.stringify(opaqueCenter([group], positions, settings, document)) ===
    JSON.stringify(opaqueCenter([hidden], positions, settings, document)),
);
