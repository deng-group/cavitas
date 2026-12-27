/**
 * Atoms entering and leaving the picture fade (`viewer/fade.ts`): the ALF cell
 * drawn by one lattice box, then by another. The atoms only the second draws go
 * into groups of their own that fade in, with every bond that has one of them at
 * an end; the atoms only the first drew go into a layer that fades out, with
 * every bond that has one of them at an end. Nothing else changes group.
 *
 * While the box moves, the atoms around it are shown, every image within
 * `AROUND_A` outside the box, in fog (veiled at least `AROUND_VEIL`, at a face,
 * and opaque); the box's own atoms stay clear.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import { drawnGroups, type DrawnGroup, type Entry } from "../src/viewer/drawn";
import { AROUND_A, AROUND_VEIL, aroundEntries, drawnBox, drawnKeys, entryKey, leavingGroups, splitFading } from "../src/viewer/fade";
import { packGroups, unpackGroups } from "../src/viewer/packed-groups";
import { atomRows, listed } from "../src/viewer/rows";
import { fractionalOf } from "../src/viewer/origin";
import { groupedEntries } from "../src/viewer/periodic-context";
import type { Vec3 } from "../src/types";

const here = dirname(fileURLToPath(import.meta.url));
const { document } = JSON.parse(readFileSync(resolve(here, "cut.fixture.json"), "utf8")) as { document: SceneDocument };
const drawn = (offset: number[], context = false) =>
  drawnGroups(document, SettingsSchema.parse({ window: { origin: [0, 0, 0], offset, tolerance: 1 }, showPeriodicContext: context })).groups;

/** Every stick as the pair of atoms it joins, whichever end owns it. */
const pairs = (groups: readonly DrawnGroup[]) =>
  groups.flatMap((group) => group.sticks.map((stick) => {
    const ends = [group.entries[stick.first], stick.endEntry ?? group.entries[stick.second]].map(entryKey).sort();
    return { pair: ends.join(" "), group, first: group.entries[stick.first], second: stick.endEntry ?? group.entries[stick.second] };
  }));

describe("fading atoms in and out", () => {
  for (const context of [false, true]) {
    it(`moving the box splits off exactly the arriving atoms and bonds (periodic context ${context ? "on" : "off"})`, () => {
      const before = drawnKeys(drawn([0, 0, 0], context));
      const after = drawn([0.3, 0.1, 0], context);
      const arriving = (entry: Entry) => (before.has(entryKey(entry)) ? undefined : "arriving1");
      const split = splitFading(after, arriving);
      const atoms = (groups: readonly DrawnGroup[]) => groups.flatMap((group) => group.entries.map(entryKey)).sort();
      expect(atoms(split)).toEqual(atoms(after));
      const newcomers = after.flatMap((group) => group.entries).filter((entry) => arriving(entry));
      expect(newcomers.length).toBeGreaterThan(0);
      for (const group of split) for (const entry of group.entries) expect(group.fade).toBe(arriving(entry));
      expect(pairs(split).map((each) => each.pair).sort()).toEqual(pairs(after).map((each) => each.pair).sort());
      for (const { group, first, second } of pairs(split)) {
        expect(group.entries).toContain(first);
        expect(group.fade).toBe(arriving(first) ?? arriving(second));
      }
      for (const group of split) for (const stick of group.sticks) {
        if (!stick.endEntry) expect(stick.second).toBeLessThan(group.entries.length);
      }
    });
  }

  it("the leaving layer is the atoms the new box drops, and every bond with an end among them", () => {
    const old = drawn([0, 0, 0]);
    const staying = drawnKeys(drawn([0.3, 0.1, 0]));
    const leaving = leavingGroups(old, staying);
    const gone = old.flatMap((group) => group.entries.map(entryKey)).filter((key) => !staying.has(key)).sort();
    expect(gone.length).toBeGreaterThan(0);
    expect(leaving.flatMap((group) => group.entries.map(entryKey)).sort()).toEqual(gone);
    const touching = pairs(old).filter(({ first, second }) => !staying.has(entryKey(first)) || !staying.has(entryKey(second)));
    expect(pairs(leaving).map((each) => each.pair).sort()).toEqual(touching.map((each) => each.pair).sort());
    expect(leaving.every((group) => group.fade === "out")).toBe(true);
  });

  /** The groups as the app opens them: prepared in a worker, and read back from columns that make each atom anew. */
  const opened = (groups: readonly DrawnGroup[]) => unpackGroups(structuredClone(packGroups(groups)));
  const CHANGES: [string, object][] = [
    ["periodic context switched off", { showPeriodicContext: false }],
    ["the boundary's guests switched off", { showGuestPeriodicContext: false }],
    ["bonds no longer completed across faces", { completeBondsAcrossFaces: false }],
    ["the box's tolerance lowered", { window: { origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 0 } }],
    ["the box moved", { window: { origin: [0, 0, 0], offset: [0.3, 0.1, 0], tolerance: 1 } }],
    ["the repeat shortened", { repeat: undefined }],
  ];
  for (const [change, settings] of CHANGES) {
    it(`a scene the app opened loses the same atoms and bonds as one drawn here: ${change}`, () => {
      const once = { count: 1, mode: "both" };
      const wide = { repeat: { a: { count: 2, mode: "positive" }, b: once, c: once } };
      const groups = (given: object) => drawnGroups(document, SettingsSchema.parse({ showPeriodicContext: true, ...given })).groups;
      const old = groups(wide), staying = drawnKeys(groups({ ...wide, ...settings }));
      const leaving = leavingGroups(opened(old), staying);
      expect(pairs(leaving).map((each) => each.pair)).toEqual(pairs(leavingGroups(old, staying)).map((each) => each.pair));
      expect(leaving.flatMap((group) => group.entries)).toEqual(leavingGroups(old, staying).flatMap((group) => group.entries));
      const held = new Set(leaving.flatMap((group) => group.entries)), keys = new Set([...held].map(entryKey));
      for (const { second } of pairs(leaving)) if (keys.has(entryKey(second))) expect(held).toContain(second);
    });
  }

  it("a bond from a leaving atom to one around the box leaves with it", () => {
    const drawnNow = drawnGroups(document, SettingsSchema.parse({ window: { origin: [0, 0, 0], offset: [0, 0, 0], tolerance: 1 }, showPeriodicContext: false }));
    const { lower, upper } = drawnBox(drawnNow.cells, [0, 0, 0]);
    const around = aroundEntries(document, document.sites.map((site) => site.cartesian), lower, upper, drawnKeys(drawnNow.groups));
    const shell = splitFading(groupedEntries(document, [...drawnNow.groups.flatMap((group) => group.entries), ...around]),
      (entry) => (entry.around !== undefined ? "around" : undefined), () => ({ around: true }));
    const arrived = splitFading(shell, (entry) => (entry.around === undefined ? "arriving1" : undefined));
    const own = arrived.filter((group) => !group.around);
    const outside = (groups: readonly DrawnGroup[]) => pairs(groups).filter(({ second }) => second.around !== undefined).map((each) => each.pair).sort();
    expect(outside(own).length).toBeGreaterThan(0);
    expect(outside(leavingGroups(own, new Set()))).toEqual(outside(own));
  });

  it("the same box drawn again fades nothing", () => {
    const before = drawnKeys(drawn([0.3, 0.1, 0]));
    const again = drawn([0.3, 0.1, 0]);
    expect(splitFading(again, (entry) => (before.has(entryKey(entry)) ? undefined : "arriving1"))).toEqual(again);
    expect(leavingGroups(again, before)).toEqual([]);
  });

  it("the box's surroundings are every image within AROUND_A outside it, solid by nearness, and none of the box's own", () => {
    const offset = [0.3, 0.1, 0];
    const settings = SettingsSchema.parse({ window: { origin: [0, 0, 0], offset, tolerance: 1 }, showPeriodicContext: false });
    const drawnNow = drawnGroups(document, settings);
    const { lower, upper } = drawnBox(drawnNow.cells, offset);
    const own = drawnKeys(drawnNow.groups);
    const around = aroundEntries(document, document.sites.map((site) => site.cartesian), lower, upper, own);
    const inverse = document.lattice.inverse;
    const spacing = [0, 1, 2].map((axis) => 1 / Math.hypot(inverse[0][axis], inverse[1][axis], inverse[2][axis]));
    const expected = new Map<string, number>();
    document.sites.forEach((site, index) => {
      const at = fractionalOf(inverse, site.cartesian);
      for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) for (let z = -2; z <= 2; z++) {
        const out = [x, y, z].map((step, axis) => Math.max(lower[axis] - at[axis] - step, at[axis] + step - upper[axis], 0) * spacing[axis]);
        const distance = Math.hypot(...out);
        const key = `${index}:${x},${y},${z}`;
        if (distance > 0 && distance < AROUND_A && !own.has(key)) expected.set(key, AROUND_VEIL + (1 - AROUND_VEIL) * (distance / AROUND_A));
      }
    });
    expect(around.length).toBeGreaterThan(0);
    expect(around.map(entryKey).sort()).toEqual([...expected.keys()].sort());
    for (const entry of around) expect(entry.around).toBeCloseTo(expected.get(entryKey(entry))!, 9);
    for (const group of drawnNow.groups) for (const row of listed(atomRows(group, document, settings))) expect([row.alpha, row.veil]).toEqual([1, 0]);
    const shell = splitFading(groupedEntries(document, [...drawnNow.groups.flatMap((group) => group.entries), ...around]),
      (entry) => (entry.around !== undefined ? "around" : undefined), () => ({ around: true })).filter((group) => group.around);
    for (const group of shell) for (const row of listed(atomRows(group, document, settings))) {
      expect(row.alpha).toBe(1);
      expect(row.veil).toBeGreaterThanOrEqual(AROUND_VEIL);
    }
  });

  it("leaves out the surroundings past a face turned to the camera, and keeps the rest", () => {
    const offset: Vec3 = [0.3, 0.1, 0];
    const settings = SettingsSchema.parse({ window: { origin: [0, 0, 0], offset, tolerance: 1 }, showPeriodicContext: false });
    const drawnNow = drawnGroups(document, settings);
    const { lower, upper } = drawnBox(drawnNow.cells, offset);
    const own = drawnKeys(drawnNow.groups);
    const coordinates = document.sites.map((site) => site.cartesian);
    const all = aroundEntries(document, coordinates, lower, upper, own);
    const [a, b, c] = document.lattice.matrix as Vec3[];
    const cross = (u: Vec3, v: Vec3): Vec3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const volume = cross(b, c).reduce((sum, value, index) => sum + value * a[index], 0);
    const outward = [cross(b, c), cross(c, a), cross(a, b)].map((vector) => vector.map((value) => value / volume));
    for (const toward of [[0.3, -0.5, 0.81], [-1, 0, 0], [0, 0, 1]] as Vec3[]) {
      const kept = aroundEntries(document, coordinates, lower, upper, own, toward);
      const front = (entry: Entry) => {
        const at = fractionalOf(document.lattice.inverse, document.sites[entry.site].cartesian);
        return [0, 1, 2].some((axis) => {
          const placed = at[axis] + entry.image![axis];
          const turned = outward[axis].reduce((sum, value, index) => sum + value * toward[index], 0);
          return (turned > 0 && placed > upper[axis]) || (turned < 0 && placed < lower[axis]);
        });
      };
      const expected = all.filter((entry) => !front(entry)).map(entryKey).sort();
      expect(kept.map(entryKey).sort()).toEqual(expected);
      expect(kept.length).toBeGreaterThan(0);
      expect(kept.length).toBeLessThan(all.length);
    }
  });
});
