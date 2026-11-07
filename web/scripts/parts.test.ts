/**
 * A named part is a draw group of its own, and its sticks follow its atoms.
 *
 * The line traced around a guest used to be a consequence of which of four
 * buckets an atom fell into: `central|image` crossed with `framework|guest`, and
 * the guest half wore the mark. A part adds a third component to that key, which
 * is the whole of the mechanism -- a group is the unit a material and its
 * uniforms are made for, so a set that wants its own ink gets its own group and
 * nothing downstream learns a second way to ask who wears what.
 *
 * What is checked here is the grouping and the stick ownership, in
 * `viewer/drawn.ts`, where the decision is made. No renderer is stood up because
 * no renderer takes part in it.
 */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { atomRows, bondRows, listed } from "../src/viewer/rows";
import {
  bondKey,
  drawnGroups,
  groupOpacity,
  partBonds,
  partOf,
} from "../src/viewer/drawn";
import { drawStyleFor } from "../src/lib/draw-style";

/** Two framework atoms bonded to each other, and a two-atom guest beside them. */
const base = {
  version: 6,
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
    { symbol: "Al", cartesian: [0, 0, 0], fractional: [0, 0, 0] },
    { symbol: "O", cartesian: [2, 0, 0], fractional: [0.2, 0, 0] },
    { symbol: "C", cartesian: [5, 5, 0], fractional: [0.5, 0.5, 0] },
    { symbol: "O", cartesian: [6.2, 5, 0], fractional: [0.62, 0.5, 0] },
  ],
  guestIndices: [2, 3],
  bonds: [
    { start: 0, end: 1, length: 2, strain: 0 },
    { start: 2, end: 3, length: 1.2, strain: 0 },
  ],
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

const edge = { color: "#ff3b30", width: 0.06, through: true, opacity: 1 };
const withParts = (parts) => ({ ...base, parts });
const byKey = (groups) => Object.fromEntries(groups.map((group) => [group.key, group]));

// --- a scene carrying no parts is the scene as it was ----------------------

{
  const { groups } = drawnGroups(base, settings);
  const keys = groups.map((group) => group.key).sort();
  check(
    "no parts leaves the four groups exactly as they were",
    JSON.stringify(keys) === JSON.stringify(["central framework", "central guest"]),
    keys.join(" | "),
  );
  const guest = byKey(groups)["central guest"];
  check("the guest keeps its own stick", guest.sticks.length === 1);
}

{
  const { groups } = drawnGroups({ ...base, parts: undefined }, settings);
  check("a document written before parts still draws", groups.length === 2);
}

// --- a part is a group of its own -----------------------------------------

{
  const document = withParts([{ name: "co2", sites: [2, 3], edge }]);
  const { groups } = drawnGroups(document, settings);
  const keys = groups.map((group) => group.key).sort();
  check(
    "a part takes a third component on the key",
    keys.includes("central guest co2"),
    keys.join(" | "),
  );
  const part = byKey(groups)["central guest co2"];
  check("the part carries its name", part.part === "co2");
  check("the part holds its own atoms", part.entries.length === 2);
  check("a bond inside the part is the part's stick", part.sticks.length === 1);
  check(
    "the framework is untouched by it",
    byKey(groups)["central framework"].entries.length === 2,
  );
}

// --- a part can cut across the framework/guest split -----------------------

{
  const document = withParts([{ name: "probe", sites: [1, 2], edge }]);
  const { groups } = drawnGroups(document, settings);
  const keys = groups.map((group) => group.key).sort();
  check(
    "a part spanning the split is two groups, one per side",
    keys.includes("central framework probe") && keys.includes("central guest probe"),
    keys.join(" | "),
  );
  const framework = byKey(groups)["central framework probe"];
  const guest = byKey(groups)["central guest probe"];
  check(
    "a bond whose ends fall in different groups is drawn as neither",
    framework.sticks.length === 0 && guest.sticks.length === 0,
  );
}

{
  // A part can elevate a bond the rule perceived; it cannot invent one. Bonds
  // are perceived in Python against a radius table the page does not carry, so
  // a page that drew a stick nobody perceived would be guessing at chemistry.
  const document = withParts([
    { name: "probe", sites: [1, 2], bonds: [{ start: 1, end: 2 }], edge },
  ]);
  const { groups } = drawnGroups(document, settings);
  const framework = byKey(groups)["central framework probe"];
  const guest = byKey(groups)["central guest probe"];
  check(
    "a part cannot invent a bond the rule never perceived",
    framework.sticks.length === 0 && guest.sticks.length === 0,
  );
}

{
  // The case naming a bond exists for: splitting one atom of a bonded pair into
  // a part of its own puts the two ends in different groups, and the stick
  // between them would otherwise be dropped by the rule that a stick has one
  // opacity. Naming it puts it back.
  const document = withParts([{ name: "carbon", sites: [2], edge }]);
  const dropped = byKey(drawnGroups(document, settings).groups);
  check(
    "splitting an atom into a part keeps the stick to what it was bonded to, drawn by the rest",
    dropped["central guest carbon"].sticks.length === 0 &&
      dropped["central guest"].sticks.length === 1 &&
      dropped["central guest"].sticks[0].endEntry?.site === 2,
  );

  const named = withParts([
    { name: "carbon", sites: [2], bonds: [{ start: 2, end: 3 }], edge },
  ]);
  const kept = byKey(drawnGroups(named, settings).groups);
  check(
    "naming that bond puts it back, in the first atom's group",
    kept["central guest carbon"].sticks.length === 1 && kept["central guest"].sticks.length === 0,
  );
}

// --- a part splits an atom away from the atoms it was grouped with ---------

{
  const document = withParts([{ name: "carbon", sites: [2], edge }]);
  const { groups } = drawnGroups(document, settings);
  const map = byKey(groups);
  check(
    "the rest of the guest stays in the guest group",
    map["central guest"].entries.length === 1 && map["central guest carbon"].entries.length === 1,
  );
  check(
    "the stick between them is still drawn, by the group outside the part",
    map["central guest"].sticks.length === 1 &&
      map["central guest carbon"].sticks.length === 0,
  );
}

// --- repeated cells carry the part too ------------------------------------

{
  const repeated = {
    ...settings,
    repeat: {
      a: { count: 2, mode: "both" },
      b: { count: 1, mode: "both" },
      c: { count: 1, mode: "both" },
    },
  };
  const document = withParts([{ name: "co2", sites: [2, 3], edge }]);
  const { groups } = drawnGroups(document, repeated);
  const keys = groups.map((group) => group.key);
  check(
    "an image cell carries the part as well as the central one",
    keys.includes("central guest co2") && keys.includes("image guest co2"),
    keys.join(" | "),
  );
  const image = byKey(groups)["image guest co2"];
  check("the image group is not central", image.central === false && image.part === "co2");
}

// --- a part selectively overrides the style it otherwise inherits ---------

{
  const repeated = {
    ...settings,
    repeat: {
      a: { count: 2, mode: "both" },
      b: { count: 1, mode: "both" },
      c: { count: 1, mode: "both" },
    },
  };
  const document = withParts([{
    name: "co2",
    sites: [2, 3],
    edge,
    style: {
      opacity: 0.4,
      periodicOpacity: 0,
      fog: 0.25,
      atomRadii: "covalent",
      atomScale: 0.6,
      stickRadius: 0.07,
    },
  }]);
  const groups = byKey(drawnGroups(document, repeated).groups);
  const central = groups["central guest co2"];
  const image = groups["image guest co2"];
  const style = drawStyleFor(repeated, document, central);
  check("a part overrides its radius table", style.radii === "covalent");
  check("a part overrides its atom scale", style.scale === 0.6);
  check("a part overrides its stick radius", style.stick === 0.07);
  check("a part overrides central opacity", groupOpacity(repeated, document, central) === 0.4);
  check("a part overrides fog level", style.fog === 0.25);
  check("an explicit zero hides only its repeated copies", groupOpacity(repeated, document, image) === 0);
  check("atom rows consume the part's size", listed(atomRows(central, document, repeated))[0].radius > 0.07);
  check("bond rows consume the part's radius", listed(bondRows(central, document, repeated))[0].radius === 0.07);
}

{
  const document = withParts([{
    name: "co2",
    sites: [2, 3],
    edge,
    style: { periodicOpacity: 1 },
  }]);
  const repeated = {
    ...settings,
    repeat: {
      a: { count: 2, mode: "both" },
      b: { count: 1, mode: "both" },
      c: { count: 1, mode: "both" },
    },
  };
  const image = byKey(drawnGroups(document, repeated).groups)["image guest co2"];
  const style = drawStyleFor(repeated, document, image);
  check("an omitted field still inherits the guest opacity", style.opacity === settings.guestOpacity);
  check("one disables only this part's periodic fade", groupOpacity(repeated, document, image) === 1);
}

{
  // A guest across the box's face: C at 0.95 bonded across it to O at 0.07. The
  // box draws it whole, at -0.05 and 0.07, and a 1 A padding shell adds its
  // copies whole too: one at 0.95 and 1.07, and those across the z = 0 face
  // it lies in.
  const document = {
    ...withParts([{
      name: "co2",
      sites: [2, 3],
      edge,
      style: { periodicOpacity: 0 },
    }]),
    sites: [
      ...base.sites.slice(0, 2),
      { symbol: "C", cartesian: [9.5, 5, 0], fractional: [0.95, 0.5, 0] },
      { symbol: "O", cartesian: [0.7, 5, 0], fractional: [0.07, 0.5, 0] },
    ],
    bonds: [base.bonds[0]],
    crossBonds: [{ start: 2, end: 3, length: 1.2, strain: 0, image: [1, 0, 0] }],
  };
  const exact = { ...settings, periodicContext: "manual" as const, boundaryPadding: 1 };
  // Padding is a sequence's (a single frame has no periodic context, 2026-11-06), so the cell is laid out as two frames.
  const still = document.sites.map((site) => site.cartesian);
  const groups = byKey(drawnGroups(document, exact, [still, still]).groups);
  check("a padding copy of a guest is a periodic context copy of its part, whole",
    groups["context guest co2"]?.entries.length === 6 && groups["context guest co2"].sticks.length === 3);
  check("a part can hide its periodic context copies", groupOpacity(exact, document, groups["context guest co2"]) === 0);
  check("the source molecule remains visible", groupOpacity(exact, document, groups["central guest co2"]) === 1);
}

// --- the lookups themselves -----------------------------------------------

{
  const document = withParts([
    { name: "co2", sites: [2, 3], edge },
    { name: "nodes", sites: [0], edge },
  ]);
  const owner = partOf(document);
  check(
    "partOf names one part per site and nothing for the rest",
    owner.get(2) === "co2" && owner.get(0) === "nodes" && owner.get(1) === undefined,
  );
}

{
  check(
    "a bond key reads the same either way round",
    bondKey(4, 5) === bondKey(5, 4),
    `${bondKey(4, 5)} vs ${bondKey(5, 4)}`,
  );
  check(
    "a bond across a face is a different bond from the one inside the cell",
    bondKey(4, 5, [1, 0, 0]) !== bondKey(4, 5),
    `${bondKey(4, 5, [1, 0, 0])} vs ${bondKey(4, 5)}`,
  );
  check(
    "an all-zero image is the bond inside the cell",
    bondKey(4, 5, [0, 0, 0]) === bondKey(4, 5),
  );
  const named = partBonds(
    withParts([{ name: "p", sites: [1, 2], bonds: [{ start: 2, end: 1 }], edge }]),
  );
  check("partBonds finds a named bond written either way round", named.get(bondKey(1, 2)) === "p");
}

// --- a part drawn in one colour --------------------------------------------

{
  const grey = 0xa0a0a0;
  const document = withParts([{ name: "carbon", sites: [2], edge, style: { color: "#a0a0a0" } }]);
  const { groups } = drawnGroups(document, settings);
  const map = byKey(groups);
  const owner = new Map(groups.flatMap((group) => group.entries.map((entry) => [entry, group])));
  const groupOf = (entry) => owner.get(entry);
  check("a coloured part's atom takes the part's colour", listed(atomRows(map["central guest carbon"], document, settings))[0].color === grey);
  check("an atom outside the part keeps its element's colour",
    listed(atomRows(map["central guest"], document, settings))[0].color !== grey);
  const [stick] = listed(bondRows(map["central guest"], document, settings, false, groupOf));
  check("a stick from the rest into the part is the part's colour at the part's end",
    stick.endColor === grey && stick.startColor !== grey);

  const both = withParts([{ name: "co2", sites: [2, 3], edge, style: { color: "#a0a0a0" } }]);
  const [inside] = listed(bondRows(byKey(drawnGroups(both, settings).groups)["central guest co2"], both, settings));
  check("a stick inside the part is the part's colour at both ends", inside.startColor === grey && inside.endColor === grey);
}
