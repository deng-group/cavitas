import { describe, expect, it } from "vitest";
import { Object3D } from "three";
import { CavityLayer } from "../src/viewer/gl/cavity-layer";
import { SettingsSchema } from "../src/settings/schema";
import { geometryKey } from "../src/viewer/geometry-key";
import { drawnCells } from "../src/lib/cells";
import type { CavityDocument, SceneDocument } from "../src/types";

const settings = SettingsSchema.parse({ showCavities: true, transition: "morph", transitionDuration: 1000,
  labelCavities: false, showPeriodicCavities: false, cavityProbeRadius: 0 });
const cavity = (label: string, x: number, radius = 2): CavityDocument => ({
  label, index: 0, group: "A", family: 0, sizeGroup: 0, radius, diameter: radius * 2,
  cartesian: [x, 5, 5], fractional: [x / 10, .5, .5], planeOffset: [0, 0, 0],
  boundaryImages: [], color: "#00aaff", occupied: false,
});
const doc = (cavities: CavityDocument[]): SceneDocument => ({
  version: 6, title: "test", lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]],
    inverse: [[.1, 0, 0], [0, .1, 0], [0, 0, .1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 },
  sites: [{ symbol: "C", cartesian: [1, 1, 1], fractional: [.1, .1, .1] }],
  guestIndices: [], guests: [], bonds: [], crossBonds: [], copies: [], cavities,
  repeat: settings.repeat, style: {},
});
function setup() {
  const layer = new CavityLayer(new Object3D());
  const update = (document: SceneDocument, now: number, waiting = false, duration = 1000) =>
    layer.update(document, settings, {}, drawnCells(document.lattice, settings.repeat, 1), {},
      { now, duration, waiting, continuous: true });
  return { layer, update };
}
const alpha = (layer: CavityLayer, label: string) => layer.drawn.get(label)!.layer.strength;

describe("cavity continuity", () => {
  it("keeps markers while waiting and joins a late answer without fading matched voids", () => {
    const { layer, update } = setup();
    update(doc([cavity("A1", 4)]), 100);
    layer.tick(1100);
    const original = layer.drawn.get("A1")!;
    update(doc([]), 1200, true);
    expect(layer.drawn.get("A1")).toBe(original);
    update(doc([cavity("B2", 4.6, 2.2)]), 1600, false, 600);
    const current = layer.drawn.get("B2")!;
    expect(current.bornAt).toBe(0);
    expect(current.layer.root.position.x).toBeCloseTo(-.6);
    const solid = alpha(layer, "B2");
    layer.tick(1900);
    expect(current.layer.root.position.x).toBeCloseTo(-.3);
    expect(alpha(layer, "B2")).toEqual(solid);
    layer.tick(2200);
    expect(current.layer.root.position.x).toBeCloseTo(0);
    expect(layer.entries).toHaveLength(1);
  });

  it("fades a split parent out and its children in while stable neighbours remain solid", () => {
    const { layer, update } = setup();
    update(doc([cavity("A1", 3), cavity("A2", 7)]), 100);
    layer.tick(1100);
    update(doc([cavity("B1", 2.7), cavity("B2", 3.3), cavity("C1", 7.2)]), 1200);
    expect(layer.entries).toHaveLength(4);
    expect(layer.drawn.get("C1")!.bornAt).toBe(0);
    expect(layer.drawn.get("B1")!.bornAt).toBe(1200);
    const departing = layer.entries.find(e => ![...layer.drawn.values()].includes(e))!;
    const was = departing.layer.strength;
    layer.tick(1700);
    expect(departing.layer.strength).toBeCloseTo(was / 2);
    layer.tick(2200);
    expect(layer.entries).toHaveLength(3);
  });

  it("treats a completed empty search as disappearance rather than a pending answer", () => {
    const { layer, update } = setup();
    update(doc([cavity("A1", 4)]), 100);
    layer.tick(1100);
    update(doc([]), 1200);
    expect(layer.drawn.size).toBe(0);
    expect(layer.entries).toHaveLength(1);
    layer.tick(2200);
    expect(layer.entries).toHaveLength(0);
  });

  it("continues from the displayed position when another answer interrupts movement", () => {
    const { layer, update } = setup();
    update(doc([cavity("A1", 4)]), 100);
    update(doc([cavity("A1", 4.8)]), 1200);
    layer.tick(1700);
    update(doc([cavity("A1", 5)]), 1700);
    expect(layer.drawn.get("A1")!.layer.root.position.x).toBeCloseTo(-.6);
    update(doc([cavity("A1", 5)]), 1800);
    layer.tick(2700);
    expect(layer.drawn.get("A1")!.layer.root.position.x).toBeCloseTo(0);
    expect(layer.drawn.get("A1")!.bornAt).toBe(0);
  });

  it("cuts matched cavities without replaying their arrival", () => {
    const { layer, update } = setup();
    update(doc([cavity("A1", 4)]), 100, false, 0);
    update(doc([cavity("B1", 4.5)]), 1200, false, 0);
    expect(layer.drawn.get("B1")!.bornAt).toBe(0);
    expect(layer.drawn.get("B1")!.layer.root.position.x).toBeCloseTo(0);
    expect(layer.tick(1200)).toBe(false);
  });
});

it("cavity results preserve framework geometry while structural edits invalidate it", () => {
  const before = doc([]), after = doc([cavity("A1", 4)]);
  expect(geometryKey(before)).toBe(geometryKey(after));
  after.sites[0].cartesian[0] += .1;
  expect(geometryKey(before)).not.toBe(geometryKey(after));
});

it("a growing cavity track changes no atom geometry or coordinate frames", () => {
  const before = doc([cavity("A1", 4)]);
  before.frames = { count: 48, sites: 1, positions: new Float32Array(144), labels: [],
    fps: 12, autoplay: false, movingFramework: true };
  const after = { ...before, frames: { ...before.frames, cavityTrack: {
    reference: 0, policy: { linkOverlap: 0.3, version: 1, digest: "test" }, labels: [], frames: [], homes: {},
  } } };
  expect(geometryKey(after)).toBe(geometryKey(before));
  after.frames.count++;
  expect(geometryKey(after)).not.toBe(geometryKey(before));
});
