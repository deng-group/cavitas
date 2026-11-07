import { describe, expect, it } from "vitest";
import { BURIED, burialFor } from "../src/viewer/gl/buried";

import { Object3D, OrthographicCamera } from "three";
import { detailFor, LEVEL } from "../src/viewer/gl/detail";
import { positionsFor } from "../src/viewer/gl/positions";
import { atomMesh } from "../src/viewer/gl/instances";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import type { AtomRow } from "../src/viewer/rows";

function targetLevel(clipped: boolean): number {
  const xyz = Float32Array.from([[-4, -4, clipped ? 80 : 0],
    ...Array.from({ length: BURIED }, (_, i) => [-4, -4, clipped ? 98.2 + i * 0.1 : 20 + i * 4])].flat());
  const positions = positionsFor(BURIED + 1); positions.hold(xyz);
  const tiles = Int32Array.from({ length: BURIED + 1 }, (_, i) => i);
  const detail = detailFor(xyz, positions, new Object3D(), tiles);
  const atoms: AtomRow[] = Array.from({ length: BURIED + 1 }, (_, site) => ({ site, offset: [0, 0, 0],
    radius: site === 0 ? (clipped ? 0.6 : 2) : (clipped ? 10 : 0.6), color: 0x808080, alpha: 1 }));
  const mesh = atomMesh(atoms, sphereMaterial());
  detail.group(1).atoms(atoms, [mesh]);
  let target = LEVEL.FULL as number;
  detail.onPlan = levels => { target = levels?.[0] ?? LEVEL.FULL; };
  const camera = new OrthographicCamera(-8, 8, 8, -8, 1, 500);
  camera.position.set(0, 0, 100); camera.lookAt(0, 0, 0); camera.updateMatrixWorld();
  detail.plan({ camera, height: 16, budget: 1, floor: 1 });
  detail.dispose(); positions.dispose(); mesh.geometry.dispose(); mesh.material.dispose();
  return target;
}

describe("conservative burial coverage", () => {
  it("does not let tiny discs at cell centres hide the visible cell corners", () => {
    const burial = burialFor(); burial.reset(16, 16);
    for (let layer = 0; layer < BURIED; layer++) burial.cover(4, 4, 0.6, layer + 1);
    // Pixel centre (5.5, 5.5) lies in this rectangle and outside every disc.
    expect(Math.hypot(5.5 - 4, 5.5 - 4)).toBeGreaterThan(0.6);
    expect(burial.buried(3, 3, 6, 6, 20)).toBe(false);
  });

  it("checks a neighbouring cell touched without reaching its centre", () => {
    const burial = burialFor(); burial.reset(16, 8);
    for (let layer = 0; layer < BURIED; layer++) burial.cover(4, 4, 6, layer + 1);
    // The first cell is covered completely; pixel centre (9.5, 7.5) is not.
    expect(Math.hypot(9.5 - 4, 7.5 - 4)).toBeGreaterThan(6);
    expect(burial.buried(3, 3, 10, 8, 20)).toBe(false);
  });

  it("does not round an occluder's back towards the camera", () => {
    const burial = burialFor(); burial.reset(8, 8);
    for (let layer = 0; layer < BURIED; layer++) burial.cover(4, 4, 20, 1 + 2 ** -25);
    expect(burial.buried(2, 2, 6, 6, 1 + 2 ** -26)).toBe(false);
  });

  it("still buries a completely covered cell under four nearer layers", () => {
    const burial = burialFor(); burial.reset(8, 8);
    for (let layer = 0; layer < BURIED; layer++) burial.cover(4, 4, 6, layer + 1);
    expect(burial.buried(0, 0, 8, 8, 20)).toBe(true);
    expect(burial.buried(1, 1, 7, 7, BURIED)).toBe(false);
    burial.reset(8, 8);
    expect(burial.buried(1, 1, 7, 7, 20)).toBe(false);
  });

  it("uses the clipped extent of the last viewport cell", () => {
    const burial = burialFor(); burial.reset(10, 9);
    for (let layer = 0; layer < BURIED; layer++) burial.cover(9, 8.5, 1.2, layer + 1);
    expect(burial.buried(8.1, 8.1, 10, 9, 20)).toBe(true);
    expect(burial.buried(12, 12, 15, 15, 20)).toBe(false);
  });

  it("keeps a production-planner target whose corners tiny foreground atoms do not hide", () => {
    expect(targetLevel(false)).toBe(LEVEL.FULL);
  });

  it("refuses foreground spheres intersecting the camera's near clipping plane", () => {
    expect(targetLevel(true)).toBe(LEVEL.FULL);
  });

  it("never certifies an uncovered point in seeded dense and disordered disc fields", () => {
    let state = 0x43981234;
    const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    for (const disordered of [false, true]) {
      const burial = burialFor(); burial.reset(37, 29);
      const discs: { x: number; y: number; r: number; back: number }[] = [];
      for (let i = 0; i < 240; i++) {
        const x = disordered ? random() * 45 - 4 : (i % 8) * 5 + Math.floor(i / 8) % 3;
        const y = disordered ? random() * 37 - 4 : Math.floor(i / 8) % 6 * 5;
        const r = 1 + random() * 15, back = 1 + random() * 12;
        discs.push({ x, y, r, back }); burial.cover(x, y, r, back);
      }
      let proofs = 0;
      for (let i = 0; i < 100; i++) {
        const x0 = random() * 30, y0 = random() * 22, x1 = x0 + 0.2 + random() * 7, y1 = y0 + 0.2 + random() * 7;
        const front = 4 + random() * 15;
        if (!burial.buried(x0, y0, x1, y1, front)) continue;
        proofs++;
        for (let v = 0; v <= 4; v++) for (let u = 0; u <= 4; u++) {
          const x = x0 + u * (x1 - x0) / 4, y = y0 + v * (y1 - y0) / 4;
          expect(discs.filter(d => d.back < front && Math.hypot(x - d.x, y - d.y) < d.r).length).toBeGreaterThanOrEqual(BURIED);
        }
      }
      expect(proofs).toBeGreaterThan(0);
    }
  });
});
