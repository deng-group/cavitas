/**
 * A 10⁷-site streamed run on the points path (`spec/rendering/webgpu.md`, "The points path"): a run whose first frame
 * declines a contact is drawn by the path, its dashes read from textures of their own, and its composer writes no
 * floats into the buffers the page lends it, which are counted at their packing alone.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import type { FrameStick } from "../src/viewer/shapes";
import { pointsRefusals } from "../src/viewer/points/eligible";
import { dashSites } from "../src/viewer/points/dashes";
import { positionsFor } from "../src/viewer/gl/positions";
import { decodeFloats, pack, packedBytes, packingOf, unpackSite, type Layout } from "../src/viewer/gl/packed-positions";
import { texelWindow } from "../src/state/stream-texels";
import type { Composer } from "../src/state/stream-composer";

const here = dirname(fileURLToPath(import.meta.url));
const { document } = JSON.parse(readFileSync(resolve(here, "cut.fixture.json"), "utf8")) as { document: SceneDocument };
const settings = SettingsSchema.parse({});

describe("a run whose first frame declines a contact", () => {
  it("is drawn by the points path, played or still", () => {
    const declining = { ...document, declined: [{ start: 0, end: 1, length: 2.5, cutoff: 2.4 }] };
    expect(pointsRefusals(declining, settings, { refusal: null, frames: true, packed: true })).toEqual([]);
    expect(pointsRefusals(declining, settings, { refusal: null, frames: false, packed: false })).toEqual([]);
  });
});

const SITES = 10;
const TILES = 2;
const layout: Layout = {
  tileOf: Int32Array.from({ length: SITES }, (_, site) => site % TILES),
  groupSites: Int32Array.from({ length: SITES }, (_, at) => SITES - 1 - at),
  tiles: TILES,
};
const placeOf = (frame: number, site: number) => [site + 0.1 * frame, 2 * site - 0.3 * frame, 0.5 * site + frame];

/** Frame `frame` as the composer's worker leaves it: packed from floats of its own into a buffer that holds no floats. */
function packedFrame(frame: number, texels: number): ArrayBuffer {
  const floats = new Float32Array(texels * 4);
  for (let site = 0; site < SITES; site += 1) floats.set([...placeOf(frame, site), 1], site * 4);
  const data = new ArrayBuffer(packedBytes(texels, TILES));
  pack(floats, layout, packingOf(data, texels, TILES)!);
  return data;
}

const dash = (start: number, end: number): FrameStick =>
  ({ start, end, offset: [0, 0, 0], endOffset: [0, 0, 0], radius: 0.1, color: "#888", opacity: 1, from: 0, to: 0.3 });

describe("a points scene's dashes", () => {
  const reference = { length: SITES, at: (site: number) => placeOf(0, site) as [number, number, number] };

  it("read their sites alone, from the scene's packed frames, as the card decodes them", () => {
    const scene = positionsFor(SITES, undefined, layout);
    const dashes = dashSites([dash(7, 3), dash(3, 9)], scene, reference);
    expect(dashes.positions.sites).toBe(3);
    expect(dashes.sticks.map(({ start, end }) => [start, end])).toEqual([[0, 1], [1, 2]]);
    const texels = scene.shape[0] * scene.shape[1];
    const data = packedFrame(5, texels);
    scene.adopt(2, data);
    expect(scene.textures[2].userData.stale).toBe(true);
    dashes.sync();
    const own = dashes.positions.textures[2].image.data as Float32Array;
    const packing = packingOf(data, texels, TILES)!;
    [7, 3, 9].forEach((site, at) => {
      const card = unpackSite(packing.texels, packing.tiles, layout, site);
      for (let axis = 0; axis < 3; axis += 1) expect(own[at * 4 + axis]).toBeCloseTo(card[axis], 4);
    });
    expect(scene.textures[2].userData.stale).toBe(true);
  });

  it("stand where the reference puts them while the scene's textures hold no frame, as a still's do", () => {
    const still = positionsFor(1);
    const dashes = dashSites([dash(4, 6)], still, reference);
    still.hold([9, 9, 9]);
    dashes.sync();
    const own = dashes.positions.from.image.data as Float32Array;
    expect([...own.subarray(0, 3)]).toEqual(placeOf(0, 4).map(Math.fround));
    expect([...own.subarray(4, 7)]).toEqual(placeOf(0, 6).map(Math.fround));
  });
});

describe("a frame packed from floats of the worker's own", () => {
  it("leaves the buffer's floats to be written, and they decode to within half a step", () => {
    const texels = 16;
    const buffer = packedFrame(3, texels);
    expect(buffer.byteLength).toBe(texels * 6 + TILES * 32);
    const data = new Float32Array(texels * 4);
    decodeFloats(data, packingOf(buffer, texels, TILES)!, layout);
    for (let site = 0; site < SITES; site += 1) {
      placeOf(3, site).forEach((value, axis) => expect(Math.abs(data[site * 4 + axis] - value)).toBeLessThan(1e-3));
      expect(data[site * 4 + 3]).toBe(1);
    }
  });

  it("is counted in the window at its packing alone", () => {
    const texels = 16;
    const asked: number[] = [];
    const composer = { offThread: true, compose: (frame: number) => asked.push(frame) } as unknown as Composer;
    const window = texelWindow(() => composer, () => 0, texels, SITES, layout);
    window.prepare([0]);
    expect(window.bytes).toBe(packedBytes(texels, TILES));
    expect(window.bytes).toBe(texels * 6 + TILES * 32);
    expect(asked).toEqual([0]);
  });
});
