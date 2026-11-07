import { describe, expect, it } from "vitest";
import { Object3D, OrthographicCamera } from "three";
import { BURIED, burialFor, CELL, worthFor } from "../src/viewer/gl/buried";
import { detailFor, LEVEL } from "../src/viewer/gl/detail";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import { atomMesh } from "../src/viewer/gl/instances";
import { positionsFor } from "../src/viewer/gl/positions";
import type { AtomRow } from "../src/viewer/rows";

describe("a stretch of the screen", () => {
  it("is buried only under BURIED atoms wholly in front of it, wherever it reaches", () => {
    const burial = burialFor();
    burial.reset(10 * CELL, 10 * CELL);
    for (let layer = 0; layer < BURIED - 1; layer += 1) burial.cover(40, 40, 30, layer);
    expect(burial.buried(30, 30, 50, 50, 100)).toBe(false);
    burial.cover(40, 40, 30, BURIED);
    expect(burial.buried(30, 30, 50, 50, 100)).toBe(true);
    // In front of the last of them, it is not under all of them.
    expect(burial.buried(30, 30, 50, 50, BURIED - 0.5)).toBe(false);
    // Reaching past the atoms, it shows.
    expect(burial.buried(0, 0, 80, 80, 100)).toBe(false);
  });
});

/**
 * A slab of atoms seen face on, with a channel bored straight through it: what
 * stands deep inside the slab is left out, and what stands at the far end of
 * the channel is drawn.
 */
describe("the detail plan", () => {
  const side = 48;
  const spacing = 1.2;
  const channel = (x: number, y: number) => Math.hypot(x - side / 2, y - side / 2) < 6;
  const reference: [number, number, number][] = [];
  for (let x = 0; x < side; x += spacing)
    for (let y = 0; y < side; y += spacing)
      for (let z = 0; z < side; z += spacing) if (!channel(x, y) || z > side - 4) reference.push([x, y, z]);
  const plug = reference.findIndex(([x, y, z]) => channel(x, y) && z > side - 4);
  const deep = reference.findIndex(([x, y, z]) => Math.abs(x - 13) < 0.6 && Math.abs(y - 13) < 0.6 && z > side / 2);
  // The 8 A bricks, numbered here so a site's brick can be asked after.
  const keys = new Map<string, number>();
  const tiles = Int32Array.from(reference, (point) => {
    const key = point.map((value) => Math.floor(value / 8)).join(",");
    if (!keys.has(key)) keys.set(key, keys.size);
    return keys.get(key)!;
  });

  // A cell corner can be spacing/sqrt(2) + CELL/(sqrt(2)*scale) from the nearest atom.
  // Whole-cell coverage needs scale > CELL/(sqrt(2)*(1 - spacing/sqrt(2))) = 37.35 px/A.
  // height 2304 gives scale 40 px/A; the old 800-high fixture gave only 13.89 px/A.
  const build = (opacity: number, price?: number, height = 2304) => {
    const positions = positionsFor(reference.length);
    const flat = Float32Array.from(reference.flat());
    positions.hold(flat);
    const root = new Object3D();
    const detail = detailFor(Float64Array.from(reference.flat()), positions, root, tiles);
    const offset = [0, 0, 0] as const;
    const atoms: AtomRow[] = reference.map((_, site) => ({ site, offset, radius: 1, color: 0x808080, alpha: 1 }));
    detail.group(opacity).atoms(atoms, [atomMesh(atoms, sphereMaterial())]);
    let levels: Uint8Array | null = null;
    detail.onPlan = (drawn) => {
      levels = drawn && Uint8Array.from(drawn);
    };
    // Looking down -z from in front of the slab's z = 0 face.
    const camera = new OrthographicCamera(-side * 0.6, side * 0.6, side * 0.6, -side * 0.6, 1, 1000);
    camera.position.set(side / 2, side / 2, -100);
    camera.lookAt(side / 2, side / 2, side);
    camera.updateMatrixWorld();
    const plan = detail.plan({ camera, height, budget: 1, floor: 1, price });
    return { plan, levels: levels as Uint8Array | null };
  };

  it("leaves out bricks buried in the slab and draws the far end of the channel", () => {
    const { plan, levels } = build(1);
    expect(plan.full).toBe(false);
    expect(plan.cost).toBeLessThan(plan.whole * 0.8);
    expect(levels![tiles[deep]]).toBe(LEVEL.NONE);
    // Behind nothing but the channel's own emptiness.
    expect(levels![tiles[plug]]).toBe(LEVEL.FULL);
  });

  it("keeps the slab drawn when its atoms cannot prove whole-cell coverage", () => {
    const { plan } = build(1, undefined, 800);
    expect(plan.full).toBe(true);
    expect(plan.cost).toBe(plan.whole);
  });

  it("hides nothing behind a translucent group", () => {
    const { plan } = build(0.5);
    expect(plan.cost).toBe(plan.whole);
  });

  it("buries what repays the counting on a machine that pays for quads", () => {
    const { plan } = build(1, 1e-3);
    expect(plan.full).toBe(false);
    expect(plan.cost).toBeLessThan(plan.whole * 0.8);
  });

  it("draws the whole scene where what it would leave out costs less than finding it", () => {
    const { plan, levels } = build(1, 1e-12);
    expect(plan.full).toBe(true);
    expect(plan.cost).toBe(plan.whole);
    expect(levels).toBeNull();
  });
});

describe("counting atoms onto the screen", () => {
  it("is never done where burying every quad on show would not repay it", () => {
    expect(worthFor().counts(1_000_000, 1, 10)).toBe(false);
    expect(worthFor().counts(1_000_000, 1, 1_000)).toBe(true);
  });

  it("waits, once it saved less than it cost, until the atoms have grown on the screen", () => {
    const worth = worthFor();
    worth.learn(1_000, 2, 1, 0.1);
    expect(worth.counts(1_000, 2, 1_000)).toBe(false);
    expect(worth.counts(1_000, 2.4, 1_000)).toBe(false);
    expect(worth.counts(1_000, 2.6, 1_000)).toBe(true);
    worth.learn(1_000, 2.6, 1, 5);
    expect(worth.counts(1_000, 1, 1_000)).toBe(true);
  });
});
