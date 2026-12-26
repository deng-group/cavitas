import { describe, expect, it } from "vitest";
import { SphereAttachment, Surroundings, WallAttachment } from "../src/engine/attachment";
import { FramePose } from "../src/viewer/frame-pose";
import { rideOf } from "./cavity-parts";
import { RegionWarp } from "../src/viewer/gl/region-warp";
import { framesOf } from "../src/state/playback-data";
import type { Mat3, SceneDocument, Vec3 } from "../src/types";

const EDGE = 12;
const matrix: Mat3 = [[EDGE, 0, 0], [3, EDGE, 0], [0, 2, EDGE]];
const inverse: Mat3 = [[1 / EDGE, 0, 0], [-3 / (EDGE * EDGE), 1 / EDGE, 0], [6 / EDGE ** 3, -2 / (EDGE * EDGE), 1 / EDGE]];

/** A framework of 4 x 4 x 4 atoms, 3 Å apart, each moved off its place by up to 0.4 Å. */
function framework(): Float32Array {
  const atoms: number[] = [];
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let a = 0; a < 4; a += 1) for (let b = 0; b < 4; b += 1) for (let c = 0; c < 4; c += 1) {
    for (let d = 0; d < 3; d += 1) atoms.push((a * matrix[0][d] + b * matrix[1][d] + c * matrix[2][d]) / 4 + 0.8 * (random() - 0.5));
  }
  return Float32Array.from(atoms);
}
const surroundings = (positions: Float32Array) => {
  const count = positions.length / 3;
  return new Surroundings({ positions, sites: Int32Array.from(Array(count).keys()), radii: new Float32Array(count).fill(1.2), matrix, inverse });
};
const shifted = (positions: Float32Array, by: Vec3) => positions.map((value, at) => value + by[at % 3]);
const shaken = (positions: Float32Array) => positions.map((value, at) => value + 0.2 * Math.sin(at * 12.9898));

describe("points in empty space carried by the atoms around them", () => {
  it("finds the nearest atom surfaces across the cell's faces, as a search of every image does", () => {
    const atoms = framework(), around = surroundings(atoms);
    for (const point of [[0.1, 0.2, 0.1], [11.9, 11, 11.5], [5, 6, 7], [-4, 20, 3]]) {
      const all: number[] = [];
      for (let atom = 0; atom < atoms.length; atom += 3) for (let a = -3; a <= 3; a += 1) for (let b = -3; b <= 3; b += 1) for (let c = -3; c <= 3; c += 1) {
        all.push(Math.hypot(...[0, 1, 2].map(d => atoms[atom + d] + a * matrix[0][d] + b * matrix[1][d] + c * matrix[2][d] - point[d])) - 1.2);
      }
      all.sort((x, y) => x - y);
      const near = around.nearest(point[0], point[1], point[2], 13);
      expect(near.count).toBe(13);
      near.gap.forEach((gap, k) => expect(gap).toBeCloseTo(all[k], 4));
      near.site.forEach((site, k) => expect(Math.hypot(...[0, 1, 2].map(d => atoms[3 * site + d] + near.offset[3 * k + d] - point[d])) - 1.2).toBeCloseTo(all[k], 4));
    }
  });

  it("takes a framework that moves as one body with it exactly, walls and spheres", () => {
    const rest = framework(), around = surroundings(rest), by: Vec3 = [0.7, -13, 2.5];
    const now = shifted(rest, by);
    const walls = new WallAttachment([1, 2, 3, 11.9, 0.1, 6], around).moves(rest, now);
    walls.forEach((value, at) => expect(value).toBeCloseTo(by[at % 3], 4));
    const change = new SphereAttachment([1.6, 1.8, 1.5], around, rest).change(rest, now, new Float64Array(4));
    by.forEach((value, d) => expect(change[d]).toBeCloseTo(value, 3));
    expect(change[3]).toBeCloseTo(0, 3);
  });

  it("stands still on the frame attached to, and is the same at a point and at its image", () => {
    const rest = framework(), around = surroundings(rest), now = shaken(rest);
    expect(Math.max(...new WallAttachment([1, 2, 3], around).moves(rest, rest).map(Math.abs))).toBe(0);
    const [x, y, z, ix, iy, iz] = new WallAttachment([1, 2, 3, 1 + EDGE - 3, 2 - EDGE, 3], around).moves(rest, now);
    expect(ix).toBeCloseTo(x, 4); expect(iy).toBeCloseTo(y, 4); expect(iz).toBeCloseTo(z, 4);
  });

  it("moves neighbouring wall points alike: no point changes hands abruptly", () => {
    const rest = framework(), around = surroundings(rest), now = shaken(rest);
    const points: number[] = [];
    for (let at = 0; at < 3000; at += 1) points.push(0.004 * at, 0.003 * at, 0.002 * at);
    const moves = new WallAttachment(points, around).moves(rest, now);
    let jump = 0;
    for (let at = 3; at < moves.length; at += 1) jump = Math.max(jump, Math.abs(moves[at] - moves[at - 3]));
    expect(jump).toBeLessThan(0.02);
  });

  it("lets a sphere swell with the framework around it", () => {
    const rest = framework(), around = surroundings(rest);
    const centre: Vec3 = [1.6, 1.8, 1.5];
    const near = around.nearest(...centre, 32);
    const now = rest.slice();
    for (let k = 0; k < 32; k += 1) for (let d = 0; d < 3; d += 1) {
      const at = 3 * near.site[k] + d;
      now[at] = rest[at] + 0.1 * (rest[at] + near.offset[3 * k + d] - centre[d]);
    }
    expect(new SphereAttachment(centre, around, rest).change(rest, now, new Float64Array(4))[3]).toBeGreaterThan(0.1);
  });
});

function scene(frames: Record<string, unknown> = {}): SceneDocument {
  const atoms = framework();
  const guest: Vec3 = [1.6, 1.8, 1.5];
  const sites = Array.from({ length: 65 }, (_, site) => ({ symbol: site < 64 ? "O" : "C",
    cartesian: site < 64 ? [...atoms.subarray(3 * site, 3 * site + 3)] : guest }));
  return { lattice: { matrix, inverse }, sites, guestIndices: [64], cavities: [], frames: { reference: 0, ...frames } } as unknown as SceneDocument;
}
function run(document: SceneDocument, moves: Vec3[], moving = true) {
  const rest = document.sites.flatMap(site => [...site.cartesian]);
  // The guest runs off on its own: nothing may follow it.
  const positions = Float32Array.from(moves.flatMap(by => rest.map((value, at) => value + (at < 192 ? by[at % 3] : 5 * by[at % 3]))));
  return framesOf({ count: moves.length, sites: 65, positions, present: null, steps: [], rigidMoves: [], rigidUnits: [], movingFramework: moving } as never);
}

describe("a run's cavities carried through its frames", () => {
  it("rides the framework and not its guests, from the frame searched", () => {
    const document = scene(), frames = run(document, [[0, 0, 0], [0.5, 0, 0], [1, 0.5, 0]]);
    const ride = rideOf(document, frames, "regions")!;
    expect(ride.walls(0)).toBeNull();
    const walls = ride.walls(2)!;
    const at = [0, 1, 2].map(axis => inverse[0][axis] + 0.5 * inverse[1][axis]);
    walls.forEach((value, k) => { if (k < 300) expect(value).toBeCloseTo(at[k % 3], 4); });
    const stands = Float32Array.from([1.6, 1.8, 1.5, 0.9, 0, 0, 1.6, 1.8, 2]);
    const carried = ride.carrier()(2, stands, 3);
    [2.6, 2.3, 1.5, 0.9, 0, 0, 2.6, 2.3, 2].forEach((value, k) => expect(carried[k]).toBeCloseTo(value, 3));
    expect(rideOf(document, frames, "regions")).toBe(ride);
  });

  it("is nothing where the framework stands still, or where every frame was searched", () => {
    const document = scene();
    expect(rideOf(document, run(document, [[0, 0, 0], [1, 0, 0]], false), "spheres")).toBeNull();
    const followed = scene({ cavityTrack: { frames: [[], []], labels: [], reference: 0, homes: {} } });
    const frames = run(followed, [[0, 0, 0], [1, 0, 0]]);
    expect(rideOf(followed, frames, "spheres")).toBeNull();
    // A track with no regions of its own leaves one frame's regions to be carried.
    expect(rideOf(followed, frames, "regions")).not.toBeNull();
  });

  it("carries a frame still to be searched from the last one that was", () => {
    const pending = scene({ cavityTrack: { pending: true, frames: [[], []], labels: [], reference: 0, homes: {}, regions: [null, null] } });
    const ride = rideOf(pending, run(pending, [[0, 0, 0], [0.5, 0, 0], [1.5, 0, 0]]), "regions")!;
    expect(ride.walls(1)).toBeNull();
    expect(ride.walls(2)![0]).toBeCloseTo(1 / EDGE, 4);
  });

  it("puts the walls where the atoms' own weights put the atoms", () => {
    const document = scene(), frames = run(document, [[0, 0, 0], [0.4, 0, 0], [1, 0, 0]]);
    const ride = rideOf(document, frames, "regions")!, pose = new FramePose(), warp = new RegionWarp();
    pose.bound(0, 0); pose.bound(1, 1); pose.bound(2, 2);
    pose.weigh([0.25, 0.25, 0.5, 0]);
    warp.place(ride, pose);
    const bytes = warp.texture.value.image.data as Uint8Array;
    expect((bytes[0] - 128) * warp.scale.value.x).toBeCloseTo(0.6 / EDGE, 4);
    pose.weigh([1, 0, 0, 0]);
    warp.place(ride, pose);
    expect(warp.scale.value.toArray()).toEqual([0, 0, 0]);
    pose.solved(3, [1, 2], [0.5, 0.5]);
    pose.weigh([0, 0, 0, 1]);
    warp.place(ride, pose);
    expect((warp.texture.value.image.data![0] - 128) * warp.scale.value.x).toBeCloseTo(0.7 / EDGE, 4);
  });
});
