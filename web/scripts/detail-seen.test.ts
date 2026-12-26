import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Object3D, OrthographicCamera } from "three";
import { detailFor, LEVEL } from "../src/viewer/gl/detail";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import { atomMesh } from "../src/viewer/gl/instances";
import { positionsFor } from "../src/viewer/gl/positions";
import type { AtomRow } from "../src/viewer/rows";

/** A row of bricks 200 angstroms long under a camera seeing the first 40, drawn without a plan as WebGPU draws it. */
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

function scene() {
  const reference = Array.from({ length: 50 }, (_, at) => [at * 4, 0, 0] as [number, number, number]);
  const positions = positionsFor(reference.length);
  positions.hold(Float32Array.from(reference.flat()));
  const detail = detailFor(Float64Array.from(reference.flat()), positions, new Object3D(), Int32Array.from(reference, ([x]) => Math.floor(x / 8)));
  const atoms: AtomRow[] = reference.map((_, site) => ({ site, offset: [0, 0, 0] as const, radius: 0.5, color: 0x808080, alpha: 1 }));
  detail.group(1).atoms(atoms, [atomMesh(atoms, sphereMaterial())]);
  const told: (number[] | null)[] = [];
  detail.onPlan = (levels) => told.push(levels && [...levels].flatMap((level, brick) => (level === LEVEL.FULL ? [brick] : [])));
  const camera = new OrthographicCamera(-20, 20, 20, -20, 1, 1000);
  const stand = (x: number) => { camera.position.set(x, 0, 100); camera.lookAt(x, 0, 0); };
  stand(20);
  const see = (budget = 1) => detail.seen!({ camera, height: 400, budget, floor: 1 });
  return { see, stand, told, detail };
}

it("tells which bricks the camera sees, once while neither it nor the atoms move", () => {
  const { see, told } = scene();
  see();
  see();
  expect(told).toHaveLength(1);
  expect(told[0]).toContain(0);
  expect(told[0]).not.toContain(24);
});

it("looks again where a quick turn of the camera ends", () => {
  const { see, stand, told } = scene();
  see();
  for (const x of [60, 100, 180]) { stand(x); see(); }
  expect(told).toHaveLength(1);
  vi.advanceTimersByTime(200);
  expect(told).toHaveLength(2);
  expect(told[1]).toContain(24);
  expect(told[1]).not.toContain(0);
});

it("wants everything of a scene a plan would draw whole", () => {
  const { see, told } = scene();
  see(1000);
  expect(told).toEqual([null]);
});

it("takes no look once the scene is gone", () => {
  const { see, stand, told, detail } = scene();
  see();
  stand(100);
  see();
  detail.dispose();
  vi.advanceTimersByTime(200);
  expect(told).toHaveLength(1);
});
