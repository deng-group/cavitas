import { expect, it, vi } from "vitest";
import { BufferGeometry, DataTexture, Mesh, PerspectiveCamera, Scene, ShaderMaterial, type WebGLRenderer } from "three";
import { refinerFor } from "../src/viewer/gl/refine";
import { pack, packedBytes, packingOf } from "../src/viewer/gl/packed-positions";
import { markPacked } from "../src/viewer/gl/packed-textures";

it("prepares fallback positions before the order probe and again when staging changes between refinement slices", () => {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("window", {
    requestAnimationFrame(callback: FrameRequestCallback) { frames.set(++id, callback); return id; },
    cancelAnimationFrame(key: number) { frames.delete(key); },
  });
  const texture = new DataTexture(new Float32Array(8), 2, 1);
  const layout = { groupSites: new Int32Array([0]), tileOf: new Int32Array([0]), tiles: 1 };
  const stage = (x: number) => {
    const buffer = new ArrayBuffer(packedBytes(2, 1));
    pack(new Float32Array([x, 4, 5, 1]), layout, packingOf(buffer, 2, 1)!);
    markPacked(texture, buffer, 2, layout, {});
    texture.userData.whole = true;
    texture.image.data.fill(0);
    texture.needsUpdate = true;
  };
  const geometry = new BufferGeometry();
  geometry.setDrawRange(0, 18);
  const mesh = new Mesh(geometry, new ShaderMaterial({ uniforms: { positionsFrom: { value: texture } } }));
  const scene = new Scene(); scene.add(mesh);
  let draws = 0;
  let expected = 3;
  const gl = {
    autoClear: true,
    getRenderTarget: () => null,
    setRenderTarget() {},
    render() {
      expect(Array.from(texture.image.data.slice(0, 4))).toEqual([expected, 4, 5, 1]);
      expect(texture.userData.whole).toBeUndefined();
      expect(texture.userData.stale).toBeUndefined();
      mesh.onBeforeRender();
      draws++;
    },
  } as unknown as WebGLRenderer;
  const present = vi.fn();
  const refiner = refinerFor(gl, scene, () => new PerspectiveCamera(),
    () => [{ full() {}, meshes: [mesh] }], () => 1,
    { size: () => ({ width: 10, height: 10 }), present });
  const tick = () => { const [key, callback] = frames.entries().next().value!; frames.delete(key); callback(0); };
  try {
    stage(3);
    refiner.schedule(); tick(); tick();
    expect(draws).toBe(2); // Probe and first real slice.
    expected = 9; stage(expected);
    while (frames.size) tick();
    expect(draws).toBe(4);
    expect(present).toHaveBeenCalledOnce();
  } finally {
    refiner.dispose(); geometry.dispose(); mesh.material.dispose(); texture.dispose(); vi.unstubAllGlobals();
  }
});
