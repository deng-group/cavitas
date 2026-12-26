/** The drawn copies of bodies that travel (`src/viewer/travelling.ts`, `spec/rendering/lattice-window.md`). */
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument, Vec3 } from "../src/types";
import { drawnGroups } from "../src/viewer/drawn";
import { imagesInBox } from "../src/viewer/origin";
import { bondRows } from "../src/viewer/rows";
import { boxOfSites, travelsOf, type Travels } from "../src/viewer/travelling";
import { sitesOf } from "../src/document/sites";

const settings = SettingsSchema.parse({ showPeriodicContext: true });
/** A framework atom, a two-atom guest bonded to itself, and a lone atom bonded to the framework where it starts. */
const START: Vec3[] = [[5, 5, 5], [2, 3, 3], [3, 3, 3], [5, 5, 7]];
function run(id = "run"): SceneDocument {
  const fractional = START.map((point) => point.map((value) => value / 10) as Vec3);
  return {
    version: 6, title: "run", lattice: { lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000,
      matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]] },
    sites: START.map((cartesian, site) => ({ symbol: ["Al", "C", "O", "H"][site], cartesian, fractional: fractional[site] })),
    guestIndices: [1, 2], bonds: [{ start: 1, end: 2, length: 1, strain: 0 }, { start: 0, end: 3, length: 2, strain: 0 }],
    crossBonds: [], copies: [], cavities: [], guests: [], repeat: settings.repeat, style: {},
    periodicContext: { id, index: 0, tracks: [0, 1, 2, 3], units: [[1, 2]], required: [], low: [], high: [],
      fractionalLow: fractional, fractionalHigh: fractional, travels: [[1, 2], [3]] },
  } as unknown as SceneDocument;
}
/** Every atom where it began, the guest `gone` further along the first vector and the lone atom as much along the third. */
const placesAt = (gone: number) => (site: number): Vec3 => START[site].map((value, axis) =>
  value + ((site === 1 || site === 2) && axis === 0 ? gone : site === 3 && axis === 2 ? gone : 0)) as Vec3;
const drawn = (travels: Travels, gone: number) => travels.groups.flatMap((group) => group.entries.map(({ site, offset }) =>
  `${site}${group.central ? "" : "'"} ${placesAt(gone)(site).map((value, axis) => +(value + offset[axis]).toFixed(3)).join(" ")}`)).sort();
const sticks = (travels: Travels) => travels.groups.reduce((sum, group) => sum + group.sticks.length, 0);

describe("bodies that travel", () => {
  it("are left out of the layout made once, and are none where periodic context is off or nothing travels", () => {
    expect(new Set(drawnGroups(run(), settings).groups.flatMap((group) => group.entries.map((entry) => entry.site)))).toEqual(new Set([0]));
    expect(travelsOf(run(), SettingsSchema.parse({ showPeriodicContext: false }))).toBeNull();
    const still = run();
    delete still.periodicContext!.travels;
    expect(travelsOf(still, settings)).toBeNull();
  });

  it("are drawn whole on their own path and in the cell, on both sides of a face they cross", () => {
    const travels = travelsOf(run(), settings)!;
    expect(travels.settle(boxOfSites(placesAt(0)))).toBe(true);
    expect(drawn(travels, 0)).toEqual(["1 2 3 3", "2 3 3 3", "3 5 5 7"]);
    // Two sticks: the guest's own, and the lone atom's to the framework, which is drawn elsewhere.
    expect(sticks(travels)).toBe(2);
    expect(travels.settle(boxOfSites(placesAt(27.5)))).toBe(true);
    expect(drawn(travels, 27.5)).toEqual(["1 -0.5 3 3", "1 29.5 3 3", "1 9.5 3 3", "2 0.5 3 3", "2 10.5 3 3", "2 30.5 3 3", "3 5 5 34.5", "3 5 5 4.5"]);
    expect(travels.groups.filter((group) => group.guest).reduce((sum, group) => sum + group.sticks.length, 0)).toBe(3);
  });

  it("change only where a copy comes or goes, and hold every copy the gap needs", () => {
    const travels = travelsOf(run(), settings)!, gap = (from: number, to: number) => (body: readonly number[], box: Float64Array) => {
      boxOfSites(placesAt(from))(body, box);
      boxOfSites(placesAt(to))(body, box);
    };
    expect(travels.settle(gap(0, 0.5))).toBe(true);
    expect(travels.settle(gap(0.5, 1))).toBe(false);
    travels.settle(gap(6, 9));
    const held = drawn(travels, 6);
    expect(held).toContain("1 8 3 3");
    expect(held).toContain("1 -2 3 3");
  });

  it("keep a picked copy wherever it goes, and let it go with the pick", () => {
    const travels = travelsOf(run(), settings)!, picked = [{ site: 2, image: [-1, 0, 0] }];
    travels.settle(boxOfSites(placesAt(41)), picked);
    expect(drawn(travels, 41).filter((copy) => copy.startsWith("1"))).toEqual(["1 3 3 3", "1 33 3 3", "1 43 3 3"]);
    expect(travels.settle(boxOfSites(placesAt(41)), picked)).toBe(false);
    expect(travels.settle(boxOfSites(placesAt(41)))).toBe(true);
    expect(drawn(travels, 41).filter((copy) => copy.startsWith("1"))).toEqual(["1 3 3 3", "1 43 3 3"]);
  });

  it("have the copy that stands in the box among them at every place", () => {
    const document = run(), travels = travelsOf(document, settings)!;
    for (let gone = -40; gone < 40; gone += 0.7) {
      travels.settle(boxOfSites(placesAt(gone)));
      const images = imagesInBox(document, settings, Float64Array.from(START.flatMap((_point, site) => placesAt(gone)(site))));
      const copies = new Set(travels.groups.flatMap((group) => group.entries.map(({ site, image }) => `${site} ${image!.join(" ")}`)));
      for (const site of [1, 2, 3]) expect(copies, `site ${site} at ${gone}`).toContain(`${site} ${images[site].join(" ")}`);
    }
  });

  it("are the cell's own in the cell under study and copies in the others, in a repeat", () => {
    const wide = SettingsSchema.parse({ showPeriodicContext: true, repeat: { a: { count: 3, mode: "both" }, b: { count: 1, mode: "both" }, c: { count: 1, mode: "both" } } });
    const travels = travelsOf(run(), wide)!;
    travels.settle(boxOfSites(placesAt(41)));
    const guest = drawn(travels, 41).filter((copy) => copy.startsWith("1"));
    expect(guest).toEqual(["1 3 3 3", "1 43 3 3", "1' -7 3 3", "1' 13 3 3", "1' 33 3 3", "1' 53 3 3"]);
  });

  it("are cut by the plane where they stand, and give their sticks both ends' sizes", () => {
    const cut = SettingsSchema.parse({ showPeriodicContext: true, cut: { hkl: [1, 0, 0], distance: 0 } }), document = run();
    const travels = travelsOf(document, cut)!;
    travels.settle(boxOfSites(placesAt(12.5)), [], placesAt(12.5));
    expect(drawn(travels, 12.5)).toEqual(["1 4.5 3 3", "3 5 5 19.5", "3 5 5 9.5"]);
    expect(sitesOf(document).length).toBe(4);
    const whole = travelsOf(document, settings)!;
    whole.settle(boxOfSites(placesAt(0)));
    const covers: number[] = [];
    for (const group of whole.groups) bondRows(group, document, settings, false, whole.groupOf).forEach((row) => covers.push(row.startCover!, row.endCover!));
    expect(covers.every((cover) => cover > 0)).toBe(true);
  });
});
