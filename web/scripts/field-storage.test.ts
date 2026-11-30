import { describe, expect, it } from "vitest";
import { BufferGeometry, Matrix4, Mesh, OrthographicCamera, Scene, Vector4, type Texture, type WebGLRenderer } from "three";
import { regionMaterial } from "../src/viewer/gl/region-material";
import { installRegionDetail } from "../src/viewer/gl/region-detail";
import { regionDetail } from "../src/viewer/region-detail";

function fixture() {
  const material = regionMaterial({}, [[1, 0, 0], [0, 1, 0], [0, 0, 1]], null);
  const data = new Uint8Array(8 * 8 * 8 * 4);
  for (const slot of ["A", "B"]) {
    material.uniforms[`regionField${slot}`].value.image = { data, width: 8, height: 8, depth: 8 };
    material.uniforms[`regionShape${slot}`].value.set(8, 8, 8);
  }
  const camera = new OrthographicCamera(-1, 1, 1, -1, .1, 100);
  camera.position.z = 5; camera.updateMatrixWorld();
  return { material, camera };
}

describe("field storage reporting", () => {
  it("counts shared CPU samples once and includes each WebGPU acceleration level", () => {
    const { material, camera } = fixture();
    regionDetail(material, new Matrix4().makeTranslation(0, 0, -5), camera.projectionMatrix, 200, 200);
    const first = material.userData.fieldDetail;
    expect(first.cpuBytes).toEqual([2052, 256, 32, 4]);
    expect(first.gpuBytes).toEqual([2061, 257, 33, 5]);
    regionDetail(material, new Matrix4().makeTranslation(0, 0, -50), camera.projectionMatrix, 20, 20);
    expect(material.userData.fieldDetail.gpuBytes).toBe(first.gpuBytes);
  });
  it("counts WebGL slot textures separately and reserves each level once, when a pane first selects it", () => {
    const { material, camera } = fixture(), mesh = new Mesh(new BufferGeometry(), material);
    const textures = new Set<Texture>(); let initialized = 0, side = 200;
    const renderer = {
      getCurrentViewport: (v: Vector4) => v.set(0, 0, side, side),
      getContext: () => ({ getParameter: () => 2048, getError: () => 0, OUT_OF_MEMORY: 1285 }),
      initTexture: (texture: Texture) => { textures.add(texture); initialized++; },
    } as unknown as WebGLRenderer;
    installRegionDetail(mesh);
    const scene = new Scene();
    const draw = () => {
      mesh.onBeforeRender(renderer, scene, camera, mesh.geometry, material, null!);
      mesh.onAfterRender(renderer, scene, camera, mesh.geometry, material, null!);
    };
    draw();
    expect(material.userData.fieldDetail.cpuBytes).toEqual([2052, 256, 32, 4]);
    expect(material.userData.fieldDetail.gpuBytes).toEqual([4100]);
    expect(textures.size).toBe(3);
    expect(initialized).toBe(3);
    side = 1;
    draw();
    expect(material.userData.fieldDetail.gpuBytes).toEqual([4100, 512, 64, 8]);
    expect(textures.size).toBe(9);
    expect(initialized).toBe(9);
    for (let i = 0; i < 25; i++) { side = i % 2 ? 1 : 200; camera.position.z++; camera.updateMatrixWorld(); draw(); }
    expect(textures.size).toBe(9);
    expect(initialized).toBe(9);
    for (const name of ["regionFieldA", "regionFieldB", "regionCurve"]) material.uniforms[name].value.dispose();
    mesh.geometry.dispose(); material.dispose();
  });
});
