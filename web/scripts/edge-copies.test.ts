/**
 * A part outlined once (`edge_copies="one"`): a formate cut by the x face of a
 * 10 angstrom cell, its O at x = 8 bonded across the face to its C at 0.3 (the
 * bond lengths are the document's, not the coordinates'; 8 is past the window's
 * 1 angstrom tolerance, so the O stays at the far face). Completing bonds across
 * faces draws a whole formate (C, H, O and the O's copy at -2) and, at the
 * opposite face, the O at 8 with the C's copy at 10.3. Only the whole one is
 * outlined.
 */

import { check } from "./harness";
import { SettingsSchema } from "../src/settings/schema";
import { drawnGroups } from "../src/viewer/drawn";
import type { SceneDocument } from "../src/types";

const at = (symbol: string, x: number, y: number) => ({ symbol, cartesian: [x, y, 5], fractional: [x / 10, y / 10, 0.5] });
const edge = { color: "#ff3b30", width: 0.06, through: true, opacity: 1 };
const scene = (copies?: "one"): SceneDocument =>
  ({
    version: 6,
    title: "",
    lattice: {
      matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]],
      inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]],
      lengths: [10, 10, 10],
      angles: [90, 90, 90],
      volume: 1000,
    },
    sites: [at("C", 0.3, 5), at("O", 8, 5), at("O", 0.9, 6), at("H", 0.9, 4.1), at("Al", 5, 5)],
    guestIndices: [],
    bonds: [
      { start: 0, end: 2, length: 1.2, strain: 0 },
      { start: 0, end: 3, length: 1.1, strain: 0 },
    ],
    crossBonds: [{ start: 0, end: 1, length: 1.2, strain: 0, image: [-1, 0, 0] }],
    copies: [],
    cavities: [],
    guests: [],
    repeat: {},
    style: {},
    parts: [{ name: "formate", sites: [0, 1, 2, 3], edge: copies ? { ...edge, copies } : edge }],
  }) as unknown as SceneDocument;

const settings = (complete: boolean) => SettingsSchema.parse({ showPeriodicContext: true, completeBondsAcrossFaces: complete });
const placed = (groups: ReturnType<typeof drawnGroups>["groups"], untraced: boolean) =>
  groups
    .filter((group) => group.part === "formate" && Boolean(group.untraced) === untraced)
    .flatMap((group) => group.entries.map((entry) => `${entry.site}@${entry.image!.join(",")}`))
    .sort();

{
  const { groups } = drawnGroups(scene("one"), settings(true));
  check("one: the whole formate is outlined, the O's copy across the face with it", placed(groups, false).join(" ") === "0@0,0,0 1@-1,0,0 2@0,0,0 3@0,0,0", placed(groups, false).join(" "));
  check("one: the half at the opposite face is drawn but not outlined", placed(groups, true).join(" ") === "0@1,0,0 1@0,0,0", placed(groups, true).join(" "));
}

{
  const { groups } = drawnGroups(scene(), settings(true));
  check("all (the default): every copy is outlined", placed(groups, true).length === 0 && placed(groups, false).length === 6, placed(groups, false).join(" "));
}

{
  const { groups } = drawnGroups(scene("one"), settings(false));
  check("one, with no whole copy drawn: every piece keeps its edge", placed(groups, true).length === 0 && placed(groups, false).length === 4, placed(groups, false).join(" "));
}
