import { describe, expect, it, vi } from "vitest";
import { cavityMoves } from "./cavity-parts";
import { memberStep } from "../src/viewer/step";
import { cavitiesOnFrame, dressedFrame } from "../src/features/cavity/track";
import { RegionStage, type RegionVolume } from "../src/viewer/gl/region-layer";
import type { CavityDocument, CavityTrackDocument, SceneDocument, TrackedCavityDocument, Vec3 } from "../src/types";

const lattice = (edge: number) => ({
  matrix: [[edge, 0, 0], [0, edge, 0], [0, 0, edge]], inverse: [[1 / edge, 0, 0], [0, 1 / edge, 0], [0, 0, 1 / edge]],
  lengths: [edge, edge, edge], angles: [90, 90, 90], volume: edge ** 3,
});
const cavity = (label: string, x: number, source?: string[]): CavityDocument => ({
  label, index: 0, group: label[0], family: 0, sizeGroup: 0, radius: 2, diameter: 4, cartesian: [x, 5, 5],
  fractional: [x / 10, .5, .5], planeOffset: [0, 0, 0], boundaryImages: [], color: "#00aaff", occupied: false,
  ...(source ? { source } : {}),
});
const frame = (edge: number, cavities: CavityDocument[], run?: string, at = 0): SceneDocument => ({
  version: 6, title: "frame", lattice: lattice(edge),
  sites: [{ symbol: "C", cartesian: [1, 1, 1], fractional: [1 / edge, 1 / edge, 1 / edge] }],
  guestIndices: [], guests: [], bonds: [], crossBonds: [], copies: [], cavities, repeat: [1, 1, 1], style: {},
  ...(run ? { selectionRun: run, selectionIndex: at } : {}),
} as unknown as SceneDocument);

describe("a step between two frames of a run whose cell changes", () => {
  it("slides the atoms across the change of cell, where frames of different runs are cut", () => {
    const before = frame(10, [], "run", 0);
    const after = frame(10.1, [], "run", 1);
    const atoms: Vec3[] = [[1, 1, 1]];
    const moved: Vec3[] = [[1.05, 1, 1]];
    expect(memberStep(before, after, atoms, moved).step.rung).toBe("identical");
    expect(memberStep(frame(10, []), frame(10.1, []), atoms, moved).step.rung).toBe("none");
  });

  it("carries each cavity by name, a split's parts from the cavity they divide, and leaves only one that closes", () => {
    const before = frame(10, [cavity("A1", 3), cavity("B1", 7), cavity("C1", 9)], "run", 0);
    const after = frame(10.1, [cavity("A1", 3.4), cavity("N1", 6.5, ["B1"]), cavity("N2", 7.6, ["B1"])], "run", 1);
    const moves = cavityMoves(before, after, after.lattice.matrix as never, after.lattice.inverse as never);
    expect(moves.map((move) => [move.label, move.previousLabel])).toEqual([["A1", "A1"], ["N1", "B1"], ["N2", "B1"]]);
    expect(moves[0].shift[0]).toBeCloseTo(-0.4, 9);
    const back = cavityMoves(after, before, before.lattice.matrix as never, before.lattice.inverse as never);
    expect(back.map((move) => [move.label, move.previousLabel])).toEqual([["A1", "A1"], ["B1", "N1"]]);
  });
});

describe("a frame of a run whose cell changes, dressed with its followed cavities", () => {
  const reference = frame(10, [cavity("A1", 3)], "run", 0);
  const tracked = (x: number, source: string[] = ["A1"]): TrackedCavityDocument =>
    ({ label: "A1", cartesian: [x, 5, 5], fractional: [x / 10, .5, .5], radius: 2.2, boundaryImages: [], event: "carried", source });
  const track = { reference: 0, policy: { linkOverlap: .3, version: 3, digest: "" }, labels: ["A1"],
    frames: [[tracked(3, [])], [tracked(3.5)]], homes: {} } as CavityTrackDocument;

  it("stands the reference search's cavities where they stood in its cell until the track arrives, so no frame is searched alone", () => {
    const dressed = dressedFrame(frame(12, []), 1, "run", { reference, track: null });
    expect(dressed.cavities[0].cartesian[0]).toBeCloseTo(3.6, 9);
    expect([dressed.selectionRun, dressed.selectionIndex]).toEqual(["run", 1]);
  });

  it("takes the frame's own cavities from the track, each with where it came from", () => {
    const dressed = dressedFrame(frame(10, []), 1, "run", { reference, track });
    expect(dressed.cavities.map((one) => [one.label, one.cartesian[0], one.radius, one.source])).toEqual([["A1", 3.5, 2.2, ["A1"]]]);
    expect(dressed.cavities[0].color).toBe("#00aaff");
  });
});

describe("a run's followed cavities, whichever way the run is drawn", () => {
  // A cavity drifting steadily along x through twelve frames, its search answer jittering by 0.3 A around that drift
  // and hopping 1.5 A on one frame, in a cell that breathes by a few per cent.
  const edges = Array.from({ length: 12 }, (_none, at) => 10 + 0.3 * Math.sin(at));
  const jitter = [0, 0.3, -0.3, 0.25, -0.3, 1.5, -0.25, 0.3, -0.3, 0.25, -0.2, 0];
  const trueX = (at: number) => 3 + 0.1 * at;
  const tracked = (at: number): TrackedCavityDocument => {
    const x = trueX(at) + jitter[at];
    return { label: "A1", cartesian: [x, edges[at] / 2, edges[at] / 2], fractional: [x / edges[at], .5, .5], radius: 2 + jitter[at] / 3,
      boundaryImages: [], event: "carried", source: at ? ["A1"] : [] };
  };
  const track = { reference: 0, policy: { linkOverlap: .3, version: 3, digest: "" }, labels: ["A1"],
    frames: edges.map((_edge, at) => [tracked(at)]), homes: {} } as CavityTrackDocument;
  const reference = frame(edges[0], [cavity("A1", 3)], "run", 0);
  const dressed = edges.map((edge, at) => dressedFrame(frame(edge, []), at, "run", { reference, track }).cavities[0]);

  it("stand on the track's smoothed path, so a frame's search noise and a one-frame hop do not move the sphere", () => {
    // Measured in the frame's own fractional coordinates, which is what the smoothing fits.
    const raw = edges.map((_edge, at) => Math.abs(tracked(at).fractional[0] * edges[at] - trueX(at)));
    const drawn = dressed.map((one, at) => Math.abs(one.fractional[0] * edges[at] - trueX(at)));
    expect(Math.max(...drawn)).toBeLessThan(0.3 * Math.max(...raw));
    expect(drawn[5]).toBeLessThan(0.3);
    expect(Math.abs(dressed[5].radius - 2)).toBeLessThan(0.15);
    // Its Cartesian centre is its fractional centre in that frame's own cell.
    dressed.forEach((one, at) => expect(one.cartesian[0]).toBeCloseTo(one.fractional[0] * edges[at], 9));
  });

  it("are the same spheres when the run is read as one scene of followed frames", () => {
    // The fixed-cell reading of the same track (the card's, `cavity-band.ts`) reads `cavitiesOnFrame` too.
    const scene = { ...reference, frames: { count: 12, cavityTrack: track } } as unknown as SceneDocument;
    edges.forEach((_edge, at) => {
      expect(cavitiesOnFrame(scene, at)[0].fractional[0]).toBeCloseTo(dressed[at].fractional[0], 12);
      expect(cavitiesOnFrame(scene, at)[0].radius).toBeCloseTo(dressed[at].radius, 12);
    });
  });

  it("keeps a cavity that crosses a cell face in its own image, smoothing only across the face", () => {
    const crossing = (at: number): TrackedCavityDocument => {
      const f = (0.96 + 0.02 * at + (at % 2 ? 0.01 : -0.01)) % 1;
      return { label: "A1", cartesian: [10 * f, 5, 5], fractional: [f, .5, .5], radius: 2, boundaryImages: [], event: "carried", source: [] };
    };
    const across = { ...track, frames: Array.from({ length: 6 }, (_none, at) => [crossing(at)]) } as CavityTrackDocument;
    const scene = { ...frame(10, [cavity("A1", 3)]), frames: { count: 6, cavityTrack: across } } as unknown as SceneDocument;
    for (let at = 0; at < 6; at += 1) {
      const drawn = cavitiesOnFrame(scene, at)[0].fractional[0];
      // Smoothed by a few hundredths of the cell, never moved a whole cell (which would be 1).
      expect(Math.abs(drawn - crossing(at).fractional[0])).toBeLessThan(0.1);
    }
  });
});

describe("the regions of a step along one run", () => {
  const grid = (point: number) => {
    const labels = new Uint8Array(27);
    labels[point] = 1;
    return { dtype: "u8", shape: [27], chunks: [Buffer.from(labels).toString("base64")], grid: [3, 3, 3] };
  };
  const volume = (point: number): RegionVolume => ({ matrix: [[3, 0, 0], [0, 3, 0], [0, 0, 3]],
    frames: [{ grid: grid(point) as never, colors: ["#336699"] }], cells: [{ offset: [0, 0, 0], opacity: 1 }] });

  it("moves each surface from one frame's to the next's at full strength, then draws the frame it landed on as itself", () => {
    vi.stubGlobal("requestAnimationFrame", () => 1);
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const stage = new RegionStage(() => undefined);
    stage.show(volume(0), {}, 0);
    const first = stage.materials()[0];
    stage.step(volume(13), {}, 100, (phase) => phase);
    const moving = stage.materials();
    expect(moving).toHaveLength(1);
    expect(moving[0]).not.toBe(first);
    expect(moving[0].uniforms.regionFade.value).toBe(1);
    expect(moving[0].uniforms.regionCurved.value).toBe(0);
    stage.show(volume(26), {}, 0);
    expect(stage.materials()).toHaveLength(1);
    stage.dispose();
    vi.unstubAllGlobals();
  });
});
