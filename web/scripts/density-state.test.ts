import { describe, expect, it } from "vitest";
import { BufferGeometry, DataTexture, Matrix4, ShaderMaterial, Vector3 } from "three";
import { densityState, sameDensityState } from "../src/viewer/gpu/density-state";
import type { DrawerContext, FrameView, Item } from "../src/viewer/gpu/drawer-context";

function fixture() {
  const ctx = { writtenOf: (texture: DataTexture) => texture.userData.written ?? 0 } as DrawerContext;
  const view = { projection: new Matrix4(), width: 320, height: 240 } as FrameView;
  const texture = new DataTexture(new Float32Array(4), 1, 1);
  const material = new ShaderMaterial({ uniforms: { positionsFrom: { value: texture }, phase: { value: 0 }, tint: { value: new Vector3(1, 0, 0) } } });
  const item = { kind: "atoms", material, modelView: new Matrix4(), count: 1, geometry: new BufferGeometry() } as Item;
  return { ctx, view, item, material, texture, state: () => densityState(ctx, [item], view) };
}

describe("retained density overlay dependencies", () => {
  it("invalidates an interactive overlay while a finest-field capture is active", () => {
    const f = fixture();
    f.material.userData.density = { mode: "surface", style: { color: "red", opacity: .35 }, place: { origin: [0, 0, 0], cells: [] } };
    const items = [{ ...f.item, kind: "density" } as Item];
    const before = densityState(f.ctx, items, f.view);
    f.material.userData.finestFields = true;
    expect(sameDensityState(before, densityState(f.ctx, items, f.view))).toBe(false);
  });
  it("reuses an identical frame and rejects camera, interpolation, upload and opaque-depth changes", () => {
    const f = fixture(); let before = f.state();
    expect(sameDensityState(before, f.state())).toBe(true);
    for (const change of [
      () => { f.item.modelView.elements[12] += 1; },
      () => { f.view.projection.elements[0] += 1; },
      () => { f.material.uniforms.phase.value = .37; },
      () => { f.texture.userData.written = 4; },
      () => { f.texture.needsUpdate = true; },
      () => { f.material.depthWrite = false; },
    ]) {
      change(); expect(sameDensityState(before, f.state())).toBe(false); before = f.state();
    }
  });
  it("disables reuse for GPU-only moving points and unknown mutable uniform inputs", () => {
    const f = fixture();
    expect(densityState(f.ctx, [{ ...f.item, points: {} } as Item], f.view)).toBeNull();
    f.material.uniforms.unknown = { value: { mutable: true } };
    expect(f.state()).toBeNull();
    expect(sameDensityState(null, null)).toBe(false);
  });
  it("observes changes to a repeated cell's opacity even when its owner object stays the same", () => {
    const f = fixture(), cell = { offset: [0, 0, 0], opacity: 1 };
    f.material.userData.density = { mode: "surface", style: { color: "red", opacity: .35 }, place: { origin: [0, 0, 0], cells: [cell] } };
    const item = { ...f.item, kind: "density" } as Item;
    const before = densityState(f.ctx, [item], f.view); cell.opacity = .5;
    expect(sameDensityState(before, densityState(f.ctx, [item], f.view))).toBe(false);
  });
});
