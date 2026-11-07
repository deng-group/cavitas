/**
 * What a lattice window through a real framework draws: the empty ALF cell under
 * four windows (anchored on a formate C, on that C and its H, on a point, and
 * the set slid by an offset), as `tests/test_viewer_cut_fixture.py` recorded
 * them with `ase.build.cut`.
 *
 * The box is a window over the endless crystal: every atom is drawn exactly
 * once, none added and none hidden, periodic context or none. With tolerance 0
 * that is ASE's cut atom for atom; with a tolerance, an atom within it of a face
 * may stand one cell across, at most that far past the opposite face, and only
 * when that joins it to more of its bonded partners.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument, Settings } from "../src/types";
import { drawnGroups, type Entry } from "../src/viewer/drawn";
import { fractionalOf } from "../src/viewer/origin";

const here = dirname(fileURLToPath(import.meta.url));
const { document, cuts } = JSON.parse(readFileSync(resolve(here, "cut.fixture.json"), "utf8")) as {
  document: SceneDocument;
  cuts: { name: string; window: Settings["window"]; ase: [string, number, number, number][]; placed: number[][] }[];
};
const rounded = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

// The same structure as a sequence, so the path a run takes is held to the same rule.
const fractional = document.sites.map((site) => fractionalOf(document.lattice.inverse, site.cartesian));
const run = { ...document, periodicContext: { id: "run", index: 0, tracks: document.sites.map((_site, index) => index),
  low: document.sites.map((site) => site.cartesian), high: document.sites.map((site) => site.cartesian),
  fractionalLow: fractional, fractionalHigh: fractional, units: [], required: [] } } as SceneDocument;

// Every bond as seen from each end, a cross bond's image turned for the far end.
const partners = document.sites.map(() => [] as { site: number; image: number[] }[]);
for (const bond of [...document.bonds ?? [], ...document.crossBonds]) {
  const image = (bond as { image?: number[] }).image ?? [0, 0, 0];
  partners[bond.start].push({ site: bond.end, image });
  partners[bond.end].push({ site: bond.start, image: image.map((value) => -value) });
}

describe.each(cuts)("ALF in the $name window", ({ window, ase, placed }) => {
  const corner = [0, 1, 2].map((axis) => window.origin[axis] + window.offset[axis]);
  const drawn = (scene: SceneDocument, context: boolean) =>
    drawnGroups(scene, SettingsSchema.parse({ window, showPeriodicContext: context }));
  const entries = drawn(document, false).groups.flatMap((group) => group.entries);
  const at = (entry: { site: number; offset: readonly number[] }) =>
    fractionalOf(document.lattice.inverse, document.sites[entry.site].cartesian.map((value, axis) => value + entry.offset[axis]));
  const row = (site: number, position: readonly number[]) => JSON.stringify([document.sites[site].symbol, ...position.map(rounded)]);
  // ASE puts an atom lying on a face on whichever side its last digit falls; the
  // page puts it on the low face, inside. One period apart, it is the same atom.
  const onLowFace = ([symbol, ...position]: [string, number, number, number]) => ({
    symbol,
    position: position.map((value, axis) => (Math.abs(value - corner[axis] - 1) < 1e-5 ? rounded(value - 1) : value)),
  });
  const inverse = document.lattice.inverse;
  const spacing = [0, 1, 2].map((axis) => 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
  const atZero = drawnGroups(document, SettingsSchema.parse({ window: { ...window, tolerance: 0 }, showPeriodicContext: false }))
    .groups.flatMap((group) => group.entries);
  /** The atoms with at least one stick the page drew, read off the sticks themselves. */
  const joined = (context: boolean, tolerance = window.tolerance) => {
    const { groups } = drawnGroups(document, SettingsSchema.parse({ window: { ...window, tolerance }, showPeriodicContext: context }));
    const ends = new Set<Entry>();
    for (const group of groups) for (const stick of group.sticks) {
      ends.add(group.entries[stick.first]);
      ends.add(stick.endEntry ?? group.entries[stick.second]);
    }
    return ends.size;
  };

  it("places every site in the image Python's copy of the rule places it in", () => {
    const shown = new Map(entries.map((entry) => [entry.site, [...entry.image!]]));
    expect(document.sites.map((_site, index) => shown.get(index))).toEqual(placed);
  });

  it("with tolerance 0 draws exactly the atoms ase.build.cut keeps, at the same positions", () => {
    const kept = ase.map(onLowFace).map(({ symbol, position }) => JSON.stringify([symbol, ...position])).sort();
    expect(atZero.map((entry) => row(entry.site, at(entry))).sort()).toEqual(kept);
  });

  it("draws every atom exactly once, none added and none hidden", () => {
    expect(entries).toHaveLength(document.sites.length);
    expect(new Set(entries.map((entry) => entry.site)).size).toBe(document.sites.length);
  });

  it("moves an atom only within the tolerance of a face, and only to join more of its partners", () => {
    const zero = new Map(atZero.map((entry) => [entry.site, entry]));
    for (const entry of entries) {
      const beyond = Math.max(...at(entry).map((value, axis) => Math.max(corner[axis] - value, value - corner[axis] - 1, 0) * spacing[axis]));
      expect(beyond).toBeLessThan(window.tolerance);
    }
    expect(joined(false)).toBeGreaterThanOrEqual(joined(false, 0));
    // A moved atom holds more of its partners where it stands than where ASE put it.
    const placed = new Set(entries.map((entry) => `${entry.site}:${entry.image}`));
    const holds = (site: number, image: readonly number[]) => partners[site].filter((partner) =>
      placed.has(`${partner.site}:${image.map((value, axis) => value + partner.image[axis])}`)).length;
    for (const entry of entries) {
      const before = zero.get(entry.site)!.image!;
      if (`${entry.image}` !== `${before}`) expect(holds(entry.site, entry.image!)).toBeGreaterThan(holds(entry.site, before));
    }
  });

  it("draws the same crop as a sequence", () => {
    const sites = (groups: { entries: Entry[] }[]) =>
      groups.flatMap((group) => group.entries).map((entry) => `${entry.site}:${entry.image}`).sort();
    expect(sites(drawn(run, false).groups)).toEqual(sites(drawn(document, false).groups));
  });

  it("with periodic context adds one layer: the far atom of every bond the crop cuts, and nothing else", () => {
    const context = drawn(document, true).groups.flatMap((group) => group.entries);
    const crop = new Set(entries.map((entry) => `${entry.site}:${entry.image}`));
    const shown = new Set(context.map((entry) => `${entry.site}:${entry.image}`));
    for (const key of crop) expect(shown).toContain(key);
    const reached = new Set(entries.flatMap((entry) => partners[entry.site].map((partner) =>
      `${partner.site}:${entry.image!.map((value, axis) => value + partner.image[axis])}`)));
    for (const key of reached) expect(shown).toContain(key);
    for (const key of shown) if (!crop.has(key)) expect(reached).toContain(key);
  });

  it("draws exactly the bonds between two drawn atoms, no more and no fewer", () => {
    const { groups } = drawn(document, false);
    const at = new Set(entries.map((entry) => `${entry.site}:${entry.image}`));
    const expected = new Set<string>();
    for (const bond of [...document.bonds ?? [], ...document.crossBonds]) {
      const hop = (bond as { image?: number[] }).image ?? [0, 0, 0];
      for (const entry of entries.filter((each) => each.site === bond.start)) {
        const far = entry.image!.map((value, axis) => value + hop[axis]);
        if (at.has(`${bond.end}:${far}`)) expected.add([`${bond.start}:${entry.image}`, `${bond.end}:${far}`].sort().join(" "));
      }
    }
    const drawnSticks = new Set(groups.flatMap((group) => group.sticks.map((stick) => {
      const first = group.entries[stick.first], second = stick.endEntry ?? group.entries[stick.second];
      return [`${first.site}:${first.image}`, `${second.site}:${second.image}`].sort().join(" ");
    })));
    expect([...drawnSticks].sort()).toEqual([...expected].sort());
  });

  it("draws no stick to an atom it does not draw", () => {
    for (const context of [false, true]) {
      const { groups } = drawn(document, context);
      const shown = new Set(groups.flatMap((group) => group.entries));
      for (const group of groups) for (const stick of group.sticks) {
        expect(shown.has(group.entries[stick.first])).toBe(true);
        expect(shown.has(stick.endEntry ?? group.entries[stick.second])).toBe(true);
      }
    }
  });
});
