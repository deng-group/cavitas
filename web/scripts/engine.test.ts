import { describe, expect, it } from "vitest";
import { correspondence, type CorrespondingItem } from "../src/engine/correspondence";
import { prepareMarker, resolveAnchor } from "../src/engine/marker-types";
import { TrackedMarkers } from "../src/engine/tracked-markers";
import { SPACINGS, scaleColor } from "../src/engine/colormaps";
import type { Mat3, Vec3 } from "../src/types";

const matrix: Mat3 = [[10, 0, 0], [3, 12, 0], [2, 1, 14]];
const inverse: Mat3 = [[.1, 0, 0], [-.025, 1 / 12, 0], [-.0125, -1 / 168, 1 / 14]];
const item = (id: string, x: number, parents: string[] = []): CorrespondingItem => ({ id, position: [x, 0, 0], parents });
const marker = (id: string, x: number, parents: string[] = []) => prepareMarker({ id, parents,
  anchor: { cartesian: [x, 5, 5] as Vec3 }, radius: 1, payload: null }, { matrix });

describe("public feature-independent services", () => {
  it("retains one-to-one identity, records births, splits and merges with new identities", () => {
    expect(correspondence([item("a", 1)], [item("candidate", 1.1)], { distanceLimit: 1 }))
      .toEqual([item("a", 1.1, ["a"])]);
    const split = correspondence([item("a", 1)], [item("a", .8), item("b", 1.2)], { distanceLimit: 1 });
    expect(split.map(part => part.parents)).toEqual([["a"], ["a"]]);
    expect(split.every(part => part.id !== "a")).toBe(true);
    const merge = correspondence(split, [item("a", 1)], { distanceLimit: 1, usedIds: new Set(["a", "b"]) });
    expect(merge[0].parents).toEqual(split.map(part => part.id).sort());
    expect(new Set([...split.map(part => part.id), "a", "b"]).has(merge[0].id)).toBe(false);
    expect(correspondence([item("a", 1)], [item("b", 8)], { distanceLimit: .1 })[0].parents).toEqual([]);
  });
  it("uses deterministic ties and explicit feature links ahead of distance", () => {
    const before = [item("z", 0), item("a", 2)], after = [item("next", 1)];
    const a = correspondence(before, after, { distanceLimit: 2 });
    expect(correspondence([...before].reverse(), after, { distanceLimit: 2 })).toEqual(a);
    expect(correspondence(before, after, { distanceLimit: 0, rule: () => [["z", "next"]] })[0]).toEqual(item("z", 1, ["z"]));
    expect(correspondence(before, after, { distanceLimit: 2, rule: () => [] })[0].parents).toEqual([]);
    expect(() => correspondence(before, after, { distanceLimit: NaN })).toThrow("distanceLimit");
    expect(() => correspondence(before, after, { distanceLimit: 2, rule: () => [["missing", "next"]] })).toThrow("adjacent frames");
  });
  it("matches across a triclinic cell face within the caller's physical distance", () => {
    const a = resolveAnchor({ fractional: [.99, .4, .4] }, { matrix });
    const b = resolveAnchor({ fractional: [.01, .4, .4] }, { matrix });
    const options = { distanceLimit: .21, cell: { matrix, inverse } };
    expect(correspondence([{ id: "a", parents: [], position: a }], [{ id: "b", position: b }], options)[0].id).toBe("a");
    expect(correspondence([{ id: "a", parents: [], position: a }], [{ id: "b", position: b }], { ...options, distanceLimit: .19 })[0].parents).toEqual([]);
  });
  it("resolves site, fractional and fixed Cartesian anchors without changing a site's identity", () => {
    expect(resolveAnchor({ site: 7, image: [1, -1, 0] }, { matrix, site: index => [index, 2, 3] })).toEqual([14, -10, 3]);
    expect(resolveAnchor({ fractional: [.5, .5, .5] }, { matrix })).toEqual([7.5, 6.5, 7]);
    expect(resolveAnchor({ cartesian: [1, 2, 3] }, { matrix })).toEqual([1, 2, 3]);
    expect(() => resolveAnchor({ site: 0, image: [0, 0, 0] }, { matrix })).toThrow("site positions");
  });
  it("prepares one timeline and reuses slots across reverse and out-of-order playback", () => {
    const frames = [[marker("a", 3)], [marker("a", 4, ["a"])], [marker("a", 5, ["a"])]];
    let reads = 0;
    const band = new TrackedMarkers({ followed: true, count: frames.length, lattice: { matrix, inverse },
      frame: index => { reads++; return frames[index] ?? []; } });
    const forward = band.between(0, 1, .25), reverse = band.between(1, 0, .75);
    expect(reverse.slots).toBe(forward.slots); expect(reverse.along).toBe(forward.along);
    const prepared = band.timeline(), count = reads;
    for (let i = 0; i < 50; i++) {
      band.between(1, 2, .5); band.between(0, 1, .9);
    }
    expect(reads).toBe(count);
    expect(prepared.present[0]).toBe(1);
  });
  it("keeps isolated arrival and departure size while their opacity changes", () => {
    const frames = [[], [marker("a", 4)], []];
    const band = new TrackedMarkers({ followed: true, count: 3, lattice: { matrix, inverse }, frame: at => frames[at] ?? [] });
    for (const first of [0, 1]) {
      const slot = band.step(first)[0];
      const half = band.place(slot, .5, { centre: [0, 0, 0], radius: 0, strength: 0 });
      expect(half.radius).toBe(1); expect(half.strength).toBe(.5);
    }
  });
  it("uses the same colour at legend and data positions, with optional feature quantization", () => {
    const position = SPACINGS.rank([1.001, 2.999], [1.1, 2, 2.9], value => Number(value.toFixed(2)));
    expect(position(1.001)).toBe(0); expect(position(2.999)).toBe(1);
    expect(scaleColor("viridis", position(2))).toBe(scaleColor("viridis", .5));
  });
  it("maps small positive scalar values without a radius-specific logarithmic floor", () => {
    const position = SPACINGS.log([1e-6, 1e-3], []);
    expect(position(1e-6)).toBe(0);
    expect(position(1e-3)).toBe(1);
    expect(position(Math.sqrt(1e-9))).toBeCloseTo(.5, 12);
  });
});

describe("pending source frames", () => {
  it("holds the preceding answer but preserves an answered empty frame", () => {
    const frames = [[marker("a", 4)], null, []];
    const band = new TrackedMarkers({ followed: true, count: 3, lattice: { matrix, inverse }, frame: at => frames[at] ?? null });
    expect(band.elements(1).map(item => item.id)).toEqual(["a"]);
    expect(band.step(0).map(slot => slot.strength)).toEqual(["whole"]);
    expect(band.elements(2)).toEqual([]);
    expect(band.step(1).map(slot => slot.strength)).toEqual(["leaves"]);
  });
});


describe("event crossfades", () => {
  it("fades every many-to-many endpoint, with exact endpoint presence and reverse playback", () => {
    const frames = [[marker("p", 3), marker("q", 7)],
      [marker("a", 2, ["p"]), marker("b", 5, ["p", "q"]), marker("c", 8, ["q"])]];
    const band = new TrackedMarkers({ followed: true, count: 2, lattice: { matrix, inverse }, frame: i => frames[i] ?? [] });
    const slots = band.step(0);
    expect(slots.map(slot => slot.key).sort()).toEqual(["a", "b", "c", "p", "q"]);
    for (const slot of slots) {
      const parent = ["p", "q"].includes(slot.key);
      const at = (phase: number) => band.place(slot, phase, { centre: [0, 0, 0], radius: 0, strength: 0 });
      expect(at(0).strength).toBe(parent ? 1 : 0);
      expect(at(.5).strength).toBe(.5);
      expect(at(1).strength).toBe(parent ? 0 : 1);
    }
    expect(band.between(1, 0, .75).slots).toBe(slots);
    expect(band.between(1, 0, .75).along).toBe(.25);
    const timeline = band.timeline(), n = timeline.lineages.length * 3;
    for (const [i, id] of timeline.lineages.entries()) {
      if (id.includes("@")) continue;
      expect(timeline.present[i * 3]).toBe(["p", "q"].includes(id) ? 1 : 0);
      expect(timeline.present[n + i * 3]).toBe(["p", "q"].includes(id) ? 0 : 1);
    }
  });
});
