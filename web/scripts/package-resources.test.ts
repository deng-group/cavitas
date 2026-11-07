import { expect, it } from "vitest";
import { atomMesh } from "../src/viewer/gl/instances";
import { sphereMaterial } from "../src/viewer/gl/imposters";
import { positionsFor } from "../src/viewer/gl/positions";
import { createRuntime, disposeRuntime, paneSlot } from "../src/state/runtime";
import type { AtomRow } from "../src/viewer/rows";

it("keeps shared rows until their last geometry releases them, then releases CPU storage", () => {
  const rows: AtomRow[] = [{ site: 0, offset: [0,0,0], radius: 1, color: 0xffffff, alpha: 1 }];
  const first = atomMesh(rows, sphereMaterial()), second = atomMesh(rows, sphereMaterial());
  const texture = first.material.uniforms.instanceRows.value;
  expect(second.material.uniforms.instanceRows.value).toBe(texture);
  first.geometry.dispose();
  expect(texture.image.data.length).toBeGreaterThan(0);
  first.geometry.dispose(); // Idempotence must not release another owner.
  expect(texture.image.data.length).toBeGreaterThan(0);
  second.geometry.dispose();
  expect(texture.image.data.length).toBe(0);
  const remount = atomMesh(rows, sphereMaterial());
  expect(remount.material.uniforms.instanceRows.value).not.toBe(texture);
  expect(remount.material.uniforms.instanceRows.value.image.data.length).toBeGreaterThan(0);
  remount.geometry.dispose();
});
it("drops position texture CPU arrays even when its disposed handle is retained", () => {
  const positions = positionsFor(100);
  const texture = positions.from;
  expect(texture.image.data.length).toBeGreaterThan(0);
  positions.dispose();
  expect(texture.image.data.length).toBe(0);
});
it("releases the runtime bootstrap and cached slots after cleanup", async () => {
  const runtime = createRuntime({ scene: { large: new Float32Array(100) } });
  const slot = paneSlot(() => ({}));
  const before = slot(runtime);
  disposeRuntime(runtime);
  await Promise.resolve();
  expect(runtime.boot).toEqual({});
  expect(slot(runtime)).not.toBe(before);
});
