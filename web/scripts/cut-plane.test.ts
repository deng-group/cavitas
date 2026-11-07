/**
 * The cut plane (`spec/rendering/cut-plane.md`) on the ALF cell: the plane is
 * the lattice plane (h k l) through the box centre plus `distance` along its
 * normal, and every drawn atom past it is hidden, with every bond to it. The
 * normal is worked out here again from the reciprocal vectors, b x c over the
 * volume and so on, rather than through the page's `inverse`.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument, Vec3 } from "../src/types";
import { drawnGroups, type DrawnGroup, type Entry } from "../src/viewer/drawn";
import { cutNormal, hklOf, planeOf, planePolygon, snappedHkl, turned } from "../src/viewer/cut-plane";
import { entryKey } from "../src/viewer/fade";
import { frameRows } from "../src/viewer/shapes";

const here = dirname(fileURLToPath(import.meta.url));
const { document } = JSON.parse(readFileSync(resolve(here, "cut.fixture.json"), "utf8")) as { document: SceneDocument };
const [a, b, c] = document.lattice.matrix as Vec3[];

const cross = (u: Vec3, v: Vec3): Vec3 => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
const dot = (u: readonly number[], v: readonly number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
const volume = dot(a, cross(b, c));
const reciprocal = [cross(b, c), cross(c, a), cross(a, b)].map((vector) => vector.map((value) => value / volume));
const normalOf = (hkl: number[]): Vec3 => {
  const raw = [0, 1, 2].map((axis) => hkl[0] * reciprocal[0][axis] + hkl[1] * reciprocal[1][axis] + hkl[2] * reciprocal[2][axis]);
  const length = Math.hypot(...raw);
  return raw.map((value) => value / length) as Vec3;
};

type Cut = { hkl: [number, number, number]; distance: number } | null;
const settingsWith = (cut: Cut, offset = [0, 0, 0], context = true) =>
  SettingsSchema.parse({ window: { origin: [0, 0, 0], offset, tolerance: 1 }, showPeriodicContext: context, cut });
const drawn = (cut: Cut, offset = [0, 0, 0], context = true, cutAt?: Vec3[]) =>
  drawnGroups(document, settingsWith(cut, offset, context), undefined, cutAt);
const entries = (groups: readonly DrawnGroup[]) => groups.flatMap((group) => group.entries);
const where = (entry: Entry, coordinates = document.sites.map((site) => site.cartesian)): Vec3 =>
  [0, 1, 2].map((axis) => coordinates[entry.site][axis] + entry.offset[axis]) as Vec3;
const sticks = (groups: readonly DrawnGroup[]) =>
  groups.flatMap((group) => group.sticks.map((stick) =>
    [group.entries[stick.first], stick.endEntry ?? group.entries[stick.second]].map(entryKey).sort().join(" ")));

/** The box centre, from the corner and the drawn cells, by hand. */
const centreOf = (offset: number[]) => {
  const { cells } = drawnGroups(document, settingsWith(null, offset));
  const low = [0, 1, 2].map((axis) => Math.min(...cells.map((cell) => cell.index[axis])) + offset[axis]);
  const high = [0, 1, 2].map((axis) => Math.max(...cells.map((cell) => cell.index[axis])) + 1 + offset[axis]);
  const middle = low.map((value, axis) => (value + high[axis]) / 2);
  return [0, 1, 2].map((axis) => middle[0] * a[axis] + middle[1] * b[axis] + middle[2] * c[axis]) as Vec3;
};
/** Whether the plane hides a point: past it on the side the normal points to. */
const hidden = (cut: NonNullable<Cut>, point: Vec3, offset = [0, 0, 0]) =>
  dot(point.map((value, axis) => value - centreOf(offset)[axis]), normalOf(cut.hkl)) > cut.distance + 1e-9;

describe("the cut plane", () => {
  it("is the lattice plane (h k l), by its reciprocal vectors", () => {
    for (const hkl of [[0, 0, 1], [1, 1, 0], [1, -2, 3], [0.3, 0.7, -0.2]]) {
      const page = cutNormal(document.lattice.inverse, hkl);
      normalOf(hkl).forEach((value, axis) => expect(page[axis]).toBeCloseTo(value, 12));
    }
    const ab = cutNormal(document.lattice.inverse, [0, 0, 1]);
    expect(Math.abs(dot(ab, a))).toBeLessThan(1e-9);
    expect(Math.abs(dot(ab, b))).toBeLessThan(1e-9);
  });

  it("reads its indices back off a normal, and Shift snaps a turned normal to low indices", () => {
    expect(hklOf(document.lattice.matrix, normalOf([1, 1, 0]))).toEqual([1, 1, 0]);
    expect(hklOf(document.lattice.matrix, normalOf([1, -2, 2]))).toEqual([0.5, -1, 1]);
    const nudged = turned(normalOf([1, 1, 0]), [0, 0, 1], 0.02);
    expect(snappedHkl(document.lattice, nudged)).toEqual([1, 1, 0]);
    expect(snappedHkl(document.lattice, normalOf([2, 2, 0]))).toEqual([1, 1, 0]);
  });

  for (const context of [true, false]) {
    for (const cut of [{ hkl: [1, 1, 0], distance: 0 }, { hkl: [0, 0, 1], distance: 2.5 }, { hkl: [1, -2, 3], distance: -1 }] as NonNullable<Cut>[]) {
      it(`hides exactly the atoms past (${cut.hkl.join(" ")}) at ${cut.distance} Å, and every bond to them (periodic context ${context ? "on" : "off"})`, () => {
        const whole = drawn(null, [0, 0, 0], context);
        const sliced = drawn(cut, [0, 0, 0], context);
        const keptKeys = entries(whole.groups).filter((entry) => !hidden(cut, where(entry))).map(entryKey).sort();
        expect(keptKeys.length).toBeGreaterThan(0);
        expect(keptKeys.length).toBeLessThan(entries(whole.groups).length);
        expect(entries(sliced.groups).map(entryKey).sort()).toEqual(keptKeys);
        const keptSet = new Set(keptKeys);
        const expected = sticks(whole.groups).filter((pair) => pair.split(" ").every((key) => keptSet.has(key))).sort();
        expect(sticks(sliced.groups).sort()).toEqual(expected);
        expect(expected.length).toBeLessThan(sticks(whole.groups).length);
      });
    }
  }

  it("hides the other side when flipped, by the same plane", () => {
    const cut = { hkl: [1, 1, 0], distance: 0.7 } as NonNullable<Cut>;
    const flipped = { hkl: [-1, -1, 0], distance: -0.7 } as NonNullable<Cut>;
    const whole = entries(drawn(null).groups).map(entryKey);
    const front = new Set(entries(drawn(cut).groups).map(entryKey));
    const back = new Set(entries(drawn(flipped).groups).map(entryKey));
    for (const key of whole) expect(front.has(key) || back.has(key)).toBe(true);
    expect([...front].filter((key) => back.has(key)).length).toBeLessThan(3);
  });

  it("moves with the box", () => {
    const cut = { hkl: [1, 0, 0], distance: 0 } as NonNullable<Cut>;
    const offset = [0.3, 0.1, 0];
    const plane = planeOf(document.lattice, settingsWith(cut, offset), drawn(null, offset).cells)!;
    centreOf(offset).forEach((value, axis) => expect(plane.centre[axis]).toBeCloseTo(value, 9));
    const sliced = entries(drawn(cut, offset).groups);
    expect(sliced.every((entry) => !hidden(cut, where(entry), offset))).toBe(true);
  });

  it("cuts a frame by the coordinates it is handed, not the document's", () => {
    const cut = { hkl: [0, 0, 1], distance: 0 } as NonNullable<Cut>;
    const pushed = document.sites.map((site) => site.cartesian.map((value, axis) => value + 100 * normalOf(cut.hkl)[axis]) as Vec3);
    expect(entries(drawn(cut, [0, 0, 0], true, pushed).groups)).toEqual([]);
    const pulled = document.sites.map((site) => site.cartesian.map((value, axis) => value - 100 * normalOf(cut.hkl)[axis]) as Vec3);
    expect(entries(drawn(cut, [0, 0, 0], true, pulled).groups).length).toBe(entries(drawn(null).groups).length);
  });

  it("crosses the box as a convex polygon lying in the plane", () => {
    for (const cut of [{ hkl: [0, 0, 1], distance: 0 }, { hkl: [1, 1, 1], distance: 1.5 }] as NonNullable<Cut>[]) {
      const plane = planeOf(document.lattice, settingsWith(cut), drawn(null).cells)!;
      const polygon = planePolygon(plane);
      expect(polygon.length).toBeGreaterThanOrEqual(3);
      for (const point of polygon) expect(Math.abs(dot(point.map((value, axis) => value - plane.point[axis]), plane.normal))).toBeLessThan(1e-9);
      const turns = polygon.map((point, index) => {
        const next = polygon[(index + 1) % polygon.length], after = polygon[(index + 2) % polygon.length];
        return dot(cross(next.map((v, k) => v - point[k]) as Vec3, after.map((v, k) => v - next[k]) as Vec3), plane.normal);
      });
      expect(turns.every((turn) => turn > 0) || turns.every((turn) => turn < 0)).toBe(true);
    }
    const missed = planeOf(document.lattice, settingsWith({ hkl: [0, 0, 1], distance: 1000 }), drawn(null).cells)!;
    expect(planePolygon(missed)).toEqual([]);
  });

  it("takes a declined contact's dashes with the atoms it hides", () => {
    // The fixture declines nothing, so its bonds stand in for declined contacts.
    const declining = { ...document, declined: (document.bonds ?? []).map((bond) => ({ start: bond.start, end: bond.end, length: bond.length, cutoff: bond.length * 0.99 })) } as SceneDocument;
    const cut = { hkl: [1, 1, 0], distance: 0 } as NonNullable<Cut>;
    const dashed = (given: Cut) => {
      const settings = SettingsSchema.parse({ ...settingsWith(given), showDeclinedBonds: true, declinedBondThreshold: 1 });
      return frameRows(declining, settings, drawnGroups(declining, settings).cells, declining.sites.map((site) => site.cartesian)).sticks;
    };
    const ends = (stick: { start: number; end: number; offset: readonly number[]; endOffset: readonly number[] }) => [
      [0, 1, 2].map((axis) => declining.sites[stick.start].cartesian[axis] + stick.offset[axis]) as Vec3,
      [0, 1, 2].map((axis) => declining.sites[stick.end].cartesian[axis] + stick.endOffset[axis]) as Vec3,
    ];
    const whole = dashed(null);
    const sliced = dashed(cut);
    expect(whole.some((stick) => ends(stick).some((point) => hidden(cut, point)))).toBe(true);
    expect(sliced.length).toBeGreaterThan(0);
    expect(sliced.every((stick) => ends(stick).every((point) => !hidden(cut, point)))).toBe(true);
    expect(sliced.length).toBe(whole.filter((stick) => ends(stick).every((point) => !hidden(cut, point))).length);
  });
});
