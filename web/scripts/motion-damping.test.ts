import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Object3D } from "three";
import { SettingsSchema } from "../src/settings/schema";
import { motionDamping } from "../src/lib/cell-damping";
import { cavitiesOnFrame, dressedFrame, smoothedTrack } from "../src/state/cavity-track";
import { cavityLabelAnchor } from "../src/state/cavity-label-anchor";
import { CavityBand } from "../src/viewer/cavity-band";
import { CavityLayer } from "../src/viewer/gl/cavity-layer";
import { drawnCells } from "../src/lib/cells";
import * as engine from "../src/engine/smoother";
import type { SceneDocument, CavityTrackDocument } from "../src/types";

const xs = Array.from({ length: 25 }, (_, i) => 4 + 0.04 * i + 0.3 * Math.sin(1.7 * i));
const matrix = [[10, 0, 0], [0, 10, 0], [0, 0, 10]];
const track = { reference: 0, labels: ["A1"], homes: {},
  policy: { version: 1, digest: "", linkOverlap: 0.3 },
  frames: xs.map((x, frame) => [{ label: "A1", cartesian: [x, 5, 5], fractional: [x / 10, 0.5, 0.5],
    radius: frame === 12 ? 3 : 1 + 0.05 * Math.sin(frame), boundaryImages: [], event: "carried", source: ["A1"] }]),
} as CavityTrackDocument;
const scene = { version: 6, title: "motion", lattice: { matrix, inverse: matrix.map(row => row.map(v => v / 100)),
  lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 }, sites: [], bonds: [], crossBonds: [], copies: [],
  guestIndices: [], guests: [], repeat: [1, 1, 1], style: {},
  cavities: [{ index: 0, label: "A1", group: "A", family: 0, sizeGroup: 0, radius: 1, diameter: 2,
    fractional: [0.4, 0.5, 0.5], cartesian: [4, 5, 5], planeOffset: [0, 0, 0], boundaryImages: [], color: "#00aaff", occupied: false }],
  frames: { count: xs.length, cavityTrack: track },
} as unknown as SceneDocument;
const settings = (damping: number, on = true) => SettingsSchema.parse({ showCavities: true, cavityProbeRadius: 0,
  labelCavities: true, showPeriodicCavities: false, smoothMotion: on, smoothMotionDamping: damping });

describe("Motion damping controls every followed path", () => {
  beforeEach(() => vi.stubGlobal("window", { document: { createElement: () => ({ getContext: () => null }) } }));
  afterEach(() => vi.unstubAllGlobals());
  it("rebuilds marker and label timelines on a setting change, and off restores raw paths including spikes", () => {
    const layer = new CavityLayer(new Object3D());
    const paths = [settings(10), settings(40), settings(40, false)].map(setting => {
      layer.update(scene, setting, {}, drawnCells(scene.lattice, setting.repeat, 1), {},
        { now: 0, duration: 0, waiting: false, continuous: true });
      const frames = layer.followed!.frames;
      return xs.map((_, frame) => [frames.frame(frame)[0], frames.frame(frame)[3], frames.frame(frame)[6]]);
    });
    for (const component of [0, 1, 2]) {
      expect(paths[0].some((p, i) => Math.abs(p[component] - paths[1][i][component]) > 1e-5)).toBe(true);
    }
    xs.forEach((x, i) => {
      expect(paths[2][i][0]).toBeCloseTo(x, 5);
      expect(paths[2][i][2]).toBeCloseTo(x, 5);
      expect(paths[2][i][1]).toBeCloseTo(track.frames[i][0].radius, 5);
    });
    layer.dispose();
  });

  it("carries independent label anchors into a changing-cell frame and the actual badge geometry", () => {
    const paths = [10, 40, 0].map(damping => xs.map((_, i) => {
      const edge = 10 + 0.1 * Math.sin(i);
      const frame = { ...scene, frames: undefined, cavities: [], lattice: { ...scene.lattice,
        matrix: [[edge, 0, 0], [0, edge, 0], [0, 0, edge]], inverse: [[1 / edge, 0, 0], [0, 1 / edge, 0], [0, 0, 1 / edge]] } } as SceneDocument;
      const dressed = dressedFrame(frame, i, "run", { reference: scene, track }, damping);
      const cavity = dressed.cavities[0];
      const layer = new CavityLayer(new Object3D());
      const setting = settings(damping || 10, damping > 0);
      layer.update(dressed, setting, {}, drawnCells(dressed.lattice, setting.repeat, 1), {},
        { now: 0, duration: 0, waiting: false, continuous: false });
      layer.tags[0].center.forEach((value, axis) => expect(value).toBeCloseTo(cavityLabelAnchor(cavity)[axis], 9));
      layer.dispose();
      expect(cavity.cartesian[0]).toBeCloseTo(cavity.fractional[0] * edge, 9);
      return [cavity.cartesian[0], cavityLabelAnchor(cavity)[0]];
    }));
    for (const axis of [0, 1]) expect(paths[0].some((p, i) => Math.abs(p[axis] - paths[1][i][axis]) > 1e-5)).toBe(true);
    paths[2].forEach((point, i) => expect(point[0]).toBeCloseTo(xs[i] / 10 * (10 + 0.1 * Math.sin(i)), 9));
    paths[2].forEach(point => expect(point[1]).toBe(point[0]));
  });

  it("reuses the track fit and does no fitting during repeated presents or reading frame data", () => {
    const damping = motionDamping(settings(40));
    const first = smoothedTrack(track, damping);
    expect(smoothedTrack(track, damping)).toBe(first);
    const fit = vi.spyOn(engine, "smoother");
    const layer = new CavityLayer(new Object3D());
    try {
      layer.update(scene, settings(40), {}, drawnCells(scene.lattice, settings(40).repeat, 1), {},
        { now: 0, duration: 0, waiting: false, continuous: true });
      const prepared = fit.mock.calls.length;
      for (let frame = 0; frame < 200; frame += 1) {
        layer.place(frame % 24, frame % 24 + 1, 0.5);
        layer.followed!.frames.frame(frame % 25);
        cavitiesOnFrame(scene, frame % 25, damping);
      }
      expect(fit).toHaveBeenCalledTimes(prepared);
      expect(smoothedTrack(track, damping)).toBe(first);
      smoothedTrack(track, 10);
      // Different split panes may use different damping on the same track.
      expect(smoothedTrack(track, damping)).toBe(first);
    } finally { fit.mockRestore(); layer.dispose(); }
  });

  it("never visits atom rows or fits anything for a million-site scene without tracked markers", () => {
    const sites = new Proxy([], { get: (_target, key) => {
      if (key === "length") return 1_000_000;
      throw new Error(`unexpected atom access: ${String(key)}`);
    } });
    const empty = { ...scene, sites, cavities: [], frames: undefined } as unknown as SceneDocument;
    const layer = new CavityLayer(new Object3D());
    const fit = vi.spyOn(engine, "smoother");
    try {
      layer.update(empty, settings(40), {}, [], {}, { now: 0, duration: 0, waiting: false, continuous: false });
      for (let i = 0; i < 200; i += 1) layer.place(0, 1, 0.5);
      expect(fit).not.toHaveBeenCalled();
    } finally { fit.mockRestore(); layer.dispose(); }
  });
});
