import { describe, expect, it } from "vitest";
import type { Texture } from "three";
import { positionsFor, shapeOf, type Packing } from "../src/viewer/gl/positions";
import { pack, packedBytes, packingOf } from "../src/viewer/gl/packed-positions";
import { dashSites } from "../src/viewer/points/dashes";
import type { FrameStick } from "../src/viewer/shapes";

const SITES = 128;
const TEXELS = shapeOf(SITES).reduce((width, height) => width * height);
const layout: Packing = {
  tileOf: Int32Array.from({ length: SITES }, (_, site) => site % 4),
  groupSites: Int32Array.from({ length: SITES }, (_, at) => (at * 37) % SITES),
  tiles: 4,
  keepPacked: true,
};
const valuesOf = (texture: Texture) => (texture.image as { data: Float32Array }).data;

function frame(frame: number, disordered = false): ArrayBuffer {
  const values = new Float32Array(TEXELS * 4);
  for (let site = 0; site < SITES; site += 1) {
    const x = disordered ? Math.sin(site * 2.1) * 9 : site % 8;
    const y = disordered ? Math.cos(site * 1.3) * 7 : Math.floor(site / 8) % 4;
    const z = disordered ? Math.sin(site * 0.9) * 5 : Math.floor(site / 32);
    // Sheared dense lattice and deterministic disordered coordinates use the same packing contract.
    values.set([x + 0.7 * y + 0.4 * z + frame, y + 0.6 * z - frame, z + frame * 0.2, 1], site * 4);
  }
  const buffer = new ArrayBuffer(packedBytes(TEXELS, layout.tiles));
  pack(values, layout, packingOf(buffer, TEXELS, layout.tiles)!);
  return buffer;
}

function siteOf(buffer: ArrayBuffer, site: number): number[] {
  const packed = packingOf(buffer, TEXELS, layout.tiles)!;
  const place = layout.groupSites.indexOf(site);
  const tile = layout.tileOf[site] * 8;
  // The CPU decode contract rounds the final sum to float32; GPU arithmetic rounds intermediate operations too.
  return [0, 1, 2].map((axis) => Math.fround(
    packed.tiles[tile + axis] + packed.texels[place * 3 + axis] / 65535 * packed.tiles[tile + 4 + axis],
  ));
}

describe.each([false, true])("packed frame ownership (disordered=%s)", (disordered) => {
  it("binds and stages packed frames without reserving float mirrors", () => {
    let staged: Texture | undefined;
    const positions = positionsFor(SITES, (texture) => { staged = texture; return false; }, layout);
    expect(positions.textures.every((texture) => valuesOf(texture).length === 4)).toBe(true);
    for (let slot = 0; slot < 4; slot += 1) positions.adopt(slot, frame(slot, disordered));
    positions.stage(frame(4, disordered));
    expect(positions.trickle()).toBe(true);
    expect(valuesOf(staged!).length).toBe(4);
    expect(positions.textures.every((texture) => valuesOf(texture).length === 4)).toBe(true);
    expect(positions.data.length).toBe(4);
    expect(positions.textures.every((texture) => texture.userData.stale)).toBe(true);
    positions.dispose();
  });

  it("decodes only the requested slot with correct xyz and presence", () => {
    const positions = positionsFor(SITES, undefined, layout);
    const frames = Array.from({ length: 4 }, (_, slot) => frame(slot, disordered));
    frames.forEach((buffer, slot) => positions.adopt(slot, buffer));
    const values = positions.data[2];
    expect(values.length).toBe(TEXELS * 4);
    for (let site = 0; site < SITES; site += 1) {
      expect([...values.subarray(site * 4, site * 4 + 3)]).toEqual(siteOf(frames[2], site));
      expect(values[site * 4 + 3]).toBe(1);
    }
    expect(positions.data[2]).toBe(values);
    expect(positions.textures.filter((_, slot) => slot !== 2).every((texture) => valuesOf(texture).length === 4)).toBe(true);
    positions.dispose();
  });

  it("drops an internal mirror on replacement while preserving a caller's old view", () => {
    const positions = positionsFor(SITES, undefined, layout);
    const before = frame(0, disordered), next = frame(9, disordered);
    positions.adopt(1, before);
    const old = positions.data[1];
    const oldSite = [...old.subarray(12, 15)];
    expect(positions.adopt(1, next)).toBe(before);
    expect(valuesOf(positions.from).length).toBe(4);
    expect(positions.frameOf(1)).toBe(next);
    expect(positions.data[1]).not.toBe(old);
    expect([...positions.data[1].subarray(12, 15)]).toEqual(siteOf(next, 3));
    expect([...old.subarray(12, 15)]).toEqual(oldSite);
    positions.dispose();
  });

  it("keeps lazy views current after staged texture swaps", () => {
    const positions = positionsFor(SITES, undefined, layout);
    const before = frame(0, disordered), next = frame(7, disordered);
    positions.adopt(1, before);
    const views = positions.data;
    const previous = positions.from;
    const held = views[1];
    positions.stage(next);
    positions.trickle();
    expect(positions.swapIn(1)).toBe(before);
    expect(valuesOf(previous).length).toBe(4);
    expect([...held.subarray(20, 23)]).toEqual(siteOf(before, 5));
    expect(valuesOf(positions.from).length).toBe(4);
    expect([...views[1].subarray(20, 23)]).toEqual(siteOf(next, 5));
    positions.dispose();
  });

  it("reads weighted sites and compact dashes without decoding a full frame", () => {
    const positions = positionsFor(SITES, undefined, layout);
    const frames = [frame(2, disordered), frame(5, disordered)];
    positions.adopt(1, frames[0]); positions.adopt(2, frames[1]); positions.mixAt(0.3);
    const site = positions.siteAt(7, new Float64Array(3));
    const a = siteOf(frames[0], 7), b = siteOf(frames[1], 7);
    a.forEach((value, axis) => expect(site[axis]).toBeCloseTo(value * 0.7 + b[axis] * 0.3, 10));
    const stick = { start: 7, end: 19, offset: [0, 0, 0], endOffset: [0, 0, 0] } as FrameStick;
    const dashes = dashSites([stick], positions, { length: SITES, at: () => [0, 0, 0] });
    dashes.sync();
    expect([...dashes.positions.data[1].subarray(0, 3)]).toEqual(a);
    expect([...dashes.positions.data[2].subarray(4, 7)]).toEqual(siteOf(frames[1], 19));
    expect(positions.textures.every((texture) => valuesOf(texture).length === 4)).toBe(true);
    dashes.dispose(); positions.dispose();
  });
});

it("makes a packed frame's floats on the upload path only when they are read, and keeps the array", () => {
  const positions = positionsFor(SITES, undefined, { ...layout, keepPacked: false });
  expect(valuesOf(positions.from).length).toBe(TEXELS * 4);
  const buffer = frame(3);
  positions.adopt(2, buffer);
  expect(valuesOf(positions.to).length).toBe(4);
  expect([...positions.data[2].subarray(0, 3)]).toEqual(siteOf(buffer, 0));
  const made = valuesOf(positions.to);
  expect(made.length).toBe(TEXELS * 4);
  const next = frame(4);
  positions.adopt(2, next);
  expect(valuesOf(positions.to)).toBe(made);
  expect([...positions.data[2].subarray(0, 3)]).toEqual(siteOf(next, 0));
  positions.hold(new Float32Array(SITES * 3).fill(4));
  expect([...positions.data[1].subarray(0, 4)]).toEqual([4, 4, 4, 1]);
  positions.dispose();
});
