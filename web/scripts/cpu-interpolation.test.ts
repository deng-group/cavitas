import { describe, expect, it } from "vitest";
import type { Vec3, RigidMoveDocument } from "../src/types";
import type { Frames } from "../src/state/playback";
import type { Composer } from "../src/state/stream-composer";
import { cpuFrames, texelWindow } from "../src/state/stream-texels";
import { pack, packedBytes, packingOf, decodeXyz, type Layout } from "../src/viewer/gl/packed-positions";
import { blendInto } from "../src/viewer/playback-companion";
import { glideInto, glideUnitsInto, pathWeights } from "../src/viewer/glide";

const SITES = 14;
const unitSites = [1, 5, 11];
const unitOffsets = [[1, 0, 0], [-0.5, 0.75, 0.1], [-0.5, -0.75, -0.1]];
const centreAt = (frame: number) => [2 * frame, 0.5 * frame * frame, frame - 2];
const turns: RigidMoveDocument = { sites: unitSites, quaternion: [Math.cos(Math.PI / 12), 0, 0, Math.sin(Math.PI / 12)],
  start: centreAt(1), end: centreAt(2) };

function sourceFrames(disordered: boolean): Float32Array[] {
  return Array.from({ length: 4 }, (_, frame) => {
    const xyz = new Float32Array(SITES * 3);
    for (let site = 0; site < SITES; site += 1) {
      const x = site % 3, y = Math.floor(site / 3) % 3, z = Math.floor(site / 9);
      xyz.set([x + 0.6 * y + 0.2 * z + frame * 0.7,
        y + 0.4 * z + frame * frame * 0.3, z - frame * 0.25], site * 3);
      if (disordered) for (let axis = 0; axis < 3; axis += 1) xyz[site * 3 + axis] += Math.sin(site * 1.7 + axis * 2.3) * 0.17;
    }
    const angle = (frame - 1) * Math.PI / 6;
    const centre = centreAt(frame);
    unitSites.forEach((site, index) => {
      const [x, y, z] = unitOffsets[index];
      xyz.set([centre[0] + x * Math.cos(angle) - y * Math.sin(angle),
        centre[1] + x * Math.sin(angle) + y * Math.cos(angle), centre[2] + z], site * 3);
    });
    return xyz;
  });
}

/** The real composed-buffer CPU route; every frame read may overwrite the preceding result. */
function trackOf(packed: boolean, disordered: boolean) {
  const layout: Layout = { tileOf: Int32Array.from({ length: SITES }, (_, site) => site % 3),
    groupSites: Int32Array.from({ length: SITES }, (_, at) => at * 5 % SITES), tiles: 3 };
  const composer = { offThread: true, compose: () => undefined,
    composeHere: () => { throw new Error("the prepared frame must be read from its real composed buffer"); } } as unknown as Composer;
  const window = texelWindow(() => composer, () => 1, SITES, SITES, packed ? layout : null);
  const snapshots = sourceFrames(disordered).map((xyz, frame) => {
    const rgba = new Float32Array(SITES * 4);
    for (let site = 0; site < SITES; site += 1) rgba.set([...xyz.subarray(site * 3, site * 3 + 3), 1], site * 4);
    if (!packed) { window.composed(frame, 1, rgba, new Float32Array(18)); return xyz; }
    const data = new ArrayBuffer(packedBytes(SITES, layout.tiles));
    const encoding = packingOf(data, SITES, layout.tiles)!;
    pack(rgba, layout, encoding);
    window.composed(frame, 1, data, new Float32Array(18));
    const decoded = new Float32Array(SITES * 3);
    decodeXyz(decoded, encoding, layout);
    return decoded;
  });
  const reader = cpuFrames(SITES, () => 1, window, composer, null);
  return { sites: SITES, frame: (frame: number) => reader.frame(frame), snapshots };
}

function cubic(snapshots: Float32Array[], phase: number): Vec3[] {
  const weights = pathWeights(phase, new Float64Array(4));
  return Array.from({ length: SITES }, (_, site) => [0, 1, 2].map(axis => {
    const at = site * 3 + axis;
    return weights[0] * snapshots[0][at] + weights[1] * snapshots[1][at] +
      weights[2] * snapshots[2][at] + weights[3] * snapshots[3][at];
  }) as Vec3);
}

for (const packed of [false, true]) for (const disordered of [false, true]) {
  describe(`CPU interpolation packed=${packed}, disordered=${disordered}`, () => {
    it("really exercises a borrowed view that the next frame read overwrites", () => {
      const track = trackOf(packed, disordered);
      const first = track.frame(0), owned = first.slice();
      expect(track.frame(3)).toBe(first);
      expect([...first]).not.toEqual([...owned]);
    });

    it("linearly blends the two requested frames and reuses the caller's vectors", () => {
      const track = trackOf(packed, disordered);
      const into: Vec3[] = Array.from({ length: SITES }, () => [99, 99, 99]);
      const firstPoint = into[0];
      const actual = blendInto(track as unknown as Frames, 0, 3, 0.25, into);
      expect(actual).toBe(into); expect(actual[0]).toBe(firstPoint);
      for (let site = 0; site < SITES; site += 1) for (let axis = 0; axis < 3; axis += 1) {
        const at = site * 3 + axis, a = track.snapshots[0][at], b = track.snapshots[3][at];
        expect(actual[site][axis]).toBe(a + (b - a) * 0.25);
      }
    });

    it.each([0, 0.37, 1])("curves the declared four frames at phase %s", phase => {
      const track = trackOf(packed, disordered);
      const reads: number[] = [], read = track.frame;
      track.frame = frame => { reads.push(frame); return read(frame); };
      const into: Vec3[] = Array.from({ length: SITES }, () => [99, 99, 99]);
      const point = into[0], flat = new Float32Array(SITES * 3);
      const actual = glideInto(track, [0, 1, 2, 3], phase, into, flat, new Float64Array(4));
      const expected = cubic(track.snapshots, phase);
      expect(actual).toBe(into);
      expect(actual[0]).toBe(point);
      expect(reads).toEqual([0, 1, 2, 3]);
      expect(actual).toEqual(expected);
      expect(flat).toEqual(Float32Array.from(expected.flat()));
      if (phase === 0 || phase === 1) expect(flat).toEqual(track.snapshots[phase === 0 ? 1 : 2]);
    });

    it.each([0, 0.37, 1])("keeps a turning unit's residuals from all four frames at phase %s", phase => {
      const track = trackOf(packed, disordered);
      const reads: number[] = [], read = track.frame;
      track.frame = frame => { reads.push(frame); return read(frame); };
      const actual = cubic(track.snapshots, phase), expected = cubic(track.snapshots, phase);
      const flat = Float32Array.from(actual.flat()), stableFlat = Float32Array.from(expected.flat());
      const stable = { sites: SITES, frame: (frame: number) => track.snapshots[frame] };
      const unitTurns = { at: [turns], before: [turns], after: [turns] };
      glideUnitsInto(stable, [0, 1, 2, 3], phase, unitTurns, expected, stableFlat, new Float64Array(4));
      glideUnitsInto(track, [0, 1, 2, 3], phase, unitTurns, actual, flat, new Float64Array(4));
      expect(reads).toEqual([1, 2, 0, 3, 0, 1, 2, 3]);
      expect(actual).toEqual(expected); expect(flat).toEqual(stableFlat);
      for (let site = 0; site < SITES; site += 1) if (!unitSites.includes(site)) {
        expect(actual[site]).toEqual(cubic(track.snapshots, phase)[site]);
      }
      if (phase === 0 || phase === 1) for (const site of unitSites) {
        expect(flat.subarray(site * 3, site * 3 + 3)).toEqual(track.snapshots[phase === 0 ? 1 : 2].subarray(site * 3, site * 3 + 3));
      }
    });
  });
}

it("keeps double-precision contributions until the final float32 upload", () => {
  const values = [-900_000_000, 1, -100_000_000, 0];
  const scratch = new Float32Array(3);
  const track = { sites: 1, frame(frame: number) { scratch[0] = values[frame]; return scratch; } };
  const flat = new Float32Array(3);
  const points = glideInto(track, [0, 1, 2, 3], 0.5, [], flat, new Float64Array(4));
  // Weights [-1, 9, 9, -1]/16: the large terms cancel and leave exactly 9/16.
  // Accumulating into float32 at each corner would lose that contribution.
  expect(points[0][0]).toBe(9 / 16);
  expect(flat[0]).toBe(9 / 16);
});
