import { describe, expect, it } from "vitest";
import { Object3D } from "three";
import { CavityBand, type SlotPlace } from "../src/viewer/cavity-band";
import { cavitiesOnFrame, searchedFrame } from "../src/state/cavity-track";
import { CavityLayer } from "../src/viewer/gl/cavity-layer";
import { SettingsSchema } from "../src/settings/schema";
import { drawnCells } from "../src/lib/cells";
import type { CavityDocument, SceneDocument, TrackedCavityDocument, Vec3 } from "../src/types";

const reference = (label: string): CavityDocument => ({
  label, index: 0, group: "A", family: 0, sizeGroup: 0, radius: 2, diameter: 4,
  cartesian: [5, 5, 5], fractional: [.5, .5, .5], planeOffset: [0, 0, 0],
  boundaryImages: [], color: "#00aaff", occupied: false,
});
const tracked = (label: string, x: number, radius: number, event: TrackedCavityDocument["event"] = "carried",
  source: string[] = [label]): TrackedCavityDocument => ({
  label, cartesian: [x, 5, 5], fractional: [x / 10, .5, .5], radius, boundaryImages: [], event, source,
});
const band = (frames: TrackedCavityDocument[][], at = 0): SceneDocument => ({
  version: 6, title: "band", lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]],
    inverse: [[.1, 0, 0], [0, .1, 0], [0, 0, .1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 },
  sites: [{ symbol: "C", cartesian: [1, 1, 1], fractional: [.1, .1, .1] }],
  guestIndices: [], guests: [], bonds: [], crossBonds: [], copies: [],
  cavities: [reference("A1"), reference("A2")], repeat: [1, 1, 1], style: {},
  frames: { cavityTrack: { reference: at, policy: { linkOverlap: .3, version: 1, digest: "" },
    labels: ["A1", "A2"], frames, homes: {} } },
} as unknown as SceneDocument);
const spot = (): SlotPlace => ({ centre: [0, 0, 0], radius: 0, strength: 0 });
const at = (scene: SceneDocument, from: number, to: number, phase: number) => {
  const cavities = new CavityBand(scene);
  const { slots, along } = cavities.between(from, to, phase);
  return new Map(slots.map((slot) => [slot.key, { ...cavities.place(slot, along, spot()), centre: [...cavities.place(slot, along, spot()).centre] as Vec3 }]));
};

describe("a followed cavity between two frames", () => {
  const carried = band([[tracked("A1", 3, 2)], [tracked("A1", 4, 2.5)], [tracked("A1", 5, 3)], [tracked("A1", 6, 3)]]);

  it("stands on its smoothed path at either end of a step, which keeps a steady drift exact", () => {
    const start = at(carried, 1, 2, 0).get("A1")!;
    const end = at(carried, 1, 2, 1).get("A1")!;
    expect(start.centre[0]).toBeCloseTo(4, 9);
    expect(end.centre[0]).toBeCloseTo(5, 9);
    expect(start.strength).toBe(1);
    expect(start.radius).toBeGreaterThan(2.3);
    expect(start.radius).toBeLessThan(2.7);
  });

  it("lets a single frame that hops away count for little, and a lasting move glide", () => {
    const xs = [5, 5, 5, 5, 5, 8, 5, 5, 5, 5, 5];
    const hop = band(xs.map((x) => [tracked("A1", x, 2)]));
    expect(at(hop, 5, 5, 0).get("A1")!.centre[0]).toBeLessThan(5.6);
    const steps = [3, 3, 3, 3, 3, 6, 6, 6, 6, 6];
    const moved = band(steps.map((x) => [tracked("A1", x, 2)]));
    const path = steps.map((_, frame) => at(moved, frame, frame, 0).get("A1")!.centre[0]);
    for (let frame = 1; frame < path.length; frame += 1) expect(path[frame] - path[frame - 1]).toBeLessThan(2);
    expect(path[0]).toBeLessThan(3.4);
    expect(path[path.length - 1]).toBeGreaterThan(5.6);
  });

  it("replaces a one-frame spike before smoothing, as an MD run whose cavity widened 1.7 A on one frame", () => {
    const radii = [3, 3.05, 2.98, 3.02, 4.7, 3.01, 2.99, 3.03, 3];
    const scene = band(radii.map((radius) => [tracked("A1", 5, radius)]));
    expect(at(scene, 4, 4, 0).get("A1")!.radius).toBeLessThan(3.1);
    const stepUp = [3, 3, 3, 3, 3, 4, 4, 4, 4, 4];
    const lasting = band(stepUp.map((radius) => [tracked("A1", 5, radius)]));
    expect(at(lasting, 9, 9, 0).get("A1")!.radius).toBeGreaterThan(3.9);
  });

  it("follows a cavity the region tracker carried with no source as one lineage, at full strength through every step", () => {
    const frames = Array.from({ length: 6 }, (_, frame) => [tracked("A1", 5 + 0.1 * frame, 2, "carried", [])]);
    const scene = band(frames);
    expect(new CavityBand(scene).timeline().lineages).toEqual(["A1"]);
    const step = at(scene, 2, 3, 0.5);
    expect([...step.keys()]).toEqual(["A1"]);
    expect(step.get("A1")!.strength).toBe(1);
  });

  it("draws a cavity drifting across a face as two instances, each present only where it reaches into the cell", () => {
    const xs = [9.5, 9.8, 10.2, 10.6];
    const scene = band(xs.map((x) => [tracked("A1", x % 10, 0.3)]));
    const timeline = new CavityBand(scene).timeline();
    expect(timeline.lineages).toEqual(["A1", "A1@-1,0,0"]);
    const sites = 3 * timeline.lineages.length;
    const presence = (lineage: number) => xs.map((_, frame) => timeline.present[frame * sites + 3 * lineage]);
    expect(presence(0)).toEqual([1, 1, 1, 0]);
    expect(presence(1)).toEqual([0, 1, 1, 1]);
    const copy = timeline.shapes.get("A1@-1,0,0")!;
    const own = timeline.shapes.get("A1")!;
    expect(copy.boundaryImages).toEqual([]);
    expect([copy.label, copy.color, copy.group, copy.family]).toEqual([own.label, own.color, own.group, own.family]);
  });

  it("carries a badge on its own, calmer path, one texel past the sphere's centre and radius", () => {
    const xs = [5, 5.6, 4.4, 5.6, 4.4, 5.6, 4.4, 5.6, 4.4, 5];
    const scene = band(xs.map((x) => [tracked("A1", x, 2)]));
    const timeline = new CavityBand(scene).timeline();
    const sites = 3 * timeline.lineages.length;
    const centre = (frame: number) => timeline.positions[3 * frame * sites];
    const badge = (frame: number) => timeline.positions[3 * (frame * sites + 2)];
    let sphereSwing = 0, badgeSwing = 0;
    for (let frame = 1; frame < xs.length; frame += 1) {
      sphereSwing += Math.abs(centre(frame) - centre(frame - 1));
      badgeSwing += Math.abs(badge(frame) - badge(frame - 1));
    }
    // Motion damping already suppresses the sphere's jitter. Both paths retain
    // affine drift, so total travel need not halve with a heavier penalty.
    expect(badgeSwing).toBeLessThan(sphereSwing);
    const bending = (at: (frame: number) => number) => xs.slice(2).reduce((sum, _x, i) =>
      sum + (at(i) - 2 * at(i + 1) + at(i + 2)) ** 2, 0);
    expect(bending(badge)).toBeLessThan(bending(centre));
    expect(timeline.present[2]).toBe(1);
  });

  it("travels the atoms' curve in between, and the step read backwards is the same curve", () => {
    const middle = at(carried, 1, 2, 0.5).get("A1")!;
    expect(middle.centre[0]).toBeCloseTo(4.5);
    expect(at(carried, 2, 1, 0.25).get("A1")!.centre[0]).toBeCloseTo(at(carried, 1, 2, 0.75).get("A1")!.centre[0]);
  });

  it("keeps one key from a frame at rest through the steps either side of it", () => {
    expect([...at(carried, 1, 1, 0).keys()]).toEqual(["A1"]);
    expect([...at(carried, 0, 1, 0.5).keys()]).toEqual(["A1"]);
    expect([...at(carried, 1, 2, 0.5).keys()]).toEqual(["A1"]);
  });

  it("divides a split parent into its children, each leaving from the parent", () => {
    const scene = band([[tracked("A1", 5, 2)], [tracked("A1a", 3, 1.5, "split", ["A1"]), tracked("A1b", 7, 1, "split", ["A1"])]]);
    const start = at(scene, 0, 1, 0);
    const end = at(scene, 0, 1, 1);
    expect([...start.keys()].sort()).toEqual(["A1", "A1a", "A1b"]);
    for (const place of start.values()) expect(place.centre).toEqual([5, 5, 5]);
    expect(start.get("A1")).toMatchObject({ radius: 2, strength: 1 });
    expect(start.get("A1a")!.strength).toBe(0);
    expect(start.get("A1b")!.strength).toBe(0);
    for (const place of at(scene, 0, 1, .5).values()) expect(place.strength).toBe(.5);
    expect(end.get("A1")!.strength).toBe(0);
    expect(end.get("A1a")).toMatchObject({ centre: [3, 5, 5], radius: 1.5, strength: 1 });
    expect(end.get("A1b")).toMatchObject({ centre: [7, 5, 5], radius: 1, strength: 1 });
  });

  it("crossfades all merge parents into a newly identified child, even when its visible name is reused", () => {
    const scene = band([[tracked("A1", 3, 2), tracked("A2", 7, 1)], [tracked("A1", 5, 2.5, "merged", ["A1", "A2"])]]);
    const merged = new CavityBand(scene).engine.elements(1)[0].id;
    expect(["A1", "A2"]).not.toContain(merged);
    const start = at(scene, 0, 1, 0), end = at(scene, 0, 1, 1);
    expect(start.get("A1")).toMatchObject({ centre: [3, 5, 5], strength: 1 });
    expect(start.get("A2")).toMatchObject({ centre: [7, 5, 5], strength: 1 });
    expect(start.get(merged)!.strength).toBe(0);
    expect(end.get(merged)).toMatchObject({ centre: [5, 5, 5], radius: 2.5, strength: 1 });
    expect(end.get("A1")!.strength).toBe(0);
    expect(end.get("A2")!.strength).toBe(0);
    for (const place of at(scene, 0, 1, .5).values()) expect(place.strength).toBe(.5);
  });

  it("fades an opening in and a closing out, each at its own size throughout", () => {
    const scene = band([[tracked("A1", 3, 2)], [tracked("N1", 7, 1.5, "born", [])]]);
    expect(at(scene, 0, 1, 0).get("N1")).toMatchObject({ radius: 1.5, strength: 0 });
    expect(at(scene, 0, 1, 0.5).get("N1")).toMatchObject({ radius: 1.5, strength: 0.5 });
    expect(at(scene, 0, 1, 1).get("N1")).toMatchObject({ radius: 1.5, strength: 1 });
    expect(at(scene, 0, 1, 0).get("A1")).toMatchObject({ radius: 2, strength: 1 });
    expect(at(scene, 0, 1, 1).get("A1")).toMatchObject({ radius: 2, strength: 0 });
    const timeline = new CavityBand(scene).timeline();
    const sites = 3 * timeline.lineages.length;
    const closing = timeline.lineages.indexOf("A1");
    expect(timeline.positions[3 * (1 * sites + 3 * closing) + 3]).toBe(2);
    expect(timeline.present[1 * sites + 3 * closing]).toBe(0);
  });

  it("reads a track whose reference is the later frame the same way", () => {
    const scene = band([[tracked("A1", 3, 2, "carried", ["A1"])], [tracked("A1", 5, 2)]], 1);
    expect(at(scene, 0, 1, 0).get("A1")!.centre).toEqual([3, 5, 5]);
    expect(at(scene, 0, 1, 1).get("A1")!.centre).toEqual([5, 5, 5]);
  });

  it("crosses a cell face the short way", () => {
    const scene = band([[tracked("A1", 9.5, 2)], [tracked("A1", 0.5, 2)]]);
    const middle = at(scene, 0, 1, 0.5).get("A1")!;
    expect(Math.abs(middle.centre[0] - 10) < 0.01 || Math.abs(middle.centre[0]) < 0.01).toBe(true);
  });
});

describe("a followed sequence's markers", () => {
  const settings = SettingsSchema.parse({ showCavities: true, transition: "morph", labelCavities: false, showPeriodicCavities: false,
    cavityProbeRadius: 0 });
  const scene = band([[tracked("A1", 3, 2)], [tracked("A1", 4, 2.5)], [tracked("A1", 5, 3)]]);

  it("are built once and moved by the frames on the card, not rebuilt or rewritten on each one", () => {
    const layer = new CavityLayer(new Object3D());
    layer.update(scene, settings, {}, drawnCells(scene.lattice, settings.repeat, 1), {},
      { now: 0, duration: 0, waiting: false, continuous: true });
    layer.place(0, 0, 0);
    const [built] = layer.entries;
    const anchored = built.layer.root.position.x;
    for (let step = 0; step <= 20; step += 1) layer.place(step < 10 ? 0 : 1, step < 10 ? 1 : 2, (step % 10) / 10);
    expect(layer.entries).toHaveLength(1);
    expect(layer.entries[0]).toBe(built);
    // The rows stand still; the lineage's texels, which the frames' weights
    // blend on the card, carry the marker to where the CPU's curve has it.
    expect(built.layer.root.position.x).toBe(anchored);
    const { frames } = layer.followed!;
    const curve = new CavityBand(scene);
    const start = curve.place(curve.step(0)[0], 0, spot()).centre[0];
    for (const [frame, first, along] of [[0, 0, 0], [1, 0, 1], [2, 1, 1]] as const) {
      const expected = curve.place(curve.step(first)[0], along, spot());
      expect(frames.frame(frame)[0] - frames.frame(0)[0]).toBeCloseTo(expected.centre[0] - start);
      expect(frames.frame(frame)[3]).toBeCloseTo(expected.radius);
    }
  });
});

describe("a followed sequence still being searched", () => {
  const pending = (frames: TrackedCavityDocument[][], count: number): SceneDocument => {
    const scene = band(frames);
    (scene.frames as { count?: number }).count = count;
    (scene.frames!.cavityTrack as { pending?: boolean }).pending = true;
    return scene;
  };
  const searched = pending([[tracked("A1", 3, 2)], [tracked("A1", 4, 2)], [tracked("A1", 5, 2)]], 6);

  it("holds the last searched frame's cavities on a frame not searched yet, rather than showing none", () => {
    for (let frame = 3; frame < 6; frame += 1) expect(searchedFrame(searched, frame)).toBe(2);
    expect(cavitiesOnFrame(searched, 5).map((cavity) => [cavity.label, cavity.cartesian[0]])).toEqual([["A1", 5]]);
  });

  it("keeps a cavity whole across every step past the searched frames, so nothing fades while the rest is searched", () => {
    for (let frame = 2; frame < 5; frame += 1) {
      for (const phase of [0, 0.5, 1]) expect(at(searched, frame, frame + 1, phase).get("A1")!.strength).toBe(1);
    }
  });
});
