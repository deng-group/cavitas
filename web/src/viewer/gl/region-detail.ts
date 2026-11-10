import { Matrix4, Vector4, type Mesh, type ShaderMaterial } from "three";
import { regionDetail } from "../region-detail";
import { reserveRegionPyramid } from "./region-pyramid";
import type { RegionLevel } from "./region-pyramid";

const viewport = new Vector4(), modelView = new Matrix4();
/** Binding swaps last for one draw only; field preparation and export always see their finest sources. */
export function installRegionDetail(mesh: Mesh): void {
  const before = mesh.onBeforeRender;
  const material = mesh.material as ShaderMaterial, u = material.uniforms;
  let restore: (() => void) | undefined;
  let tables: readonly (readonly RegionLevel[])[] = [], gpuBytes: number[] = [];
  mesh.onBeforeRender = function (renderer, scene, camera, geometry, givenMaterial, group) {
    before.call(this, renderer, scene, camera, geometry, givenMaterial, group);
    renderer.getCurrentViewport(viewport);
    modelView.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    const detail = regionDetail(material, modelView, camera.projectionMatrix, viewport.z, viewport.w, Boolean(camera.userData.finestFields));
    const names = ["regionFieldA", "regionFieldB", "regionCurve"];
    const sources = names.map(name => u[name].value);
    const levels = sources.map((source, i) => reserveRegionPyramid(renderer, source, i === 2 ? "curve" : "region"));
    if (levels.some((p, i) => p !== tables[i])) {
      tables = levels;
      gpuBytes = Array.from({ length: Math.max(...levels.map(p => p.length)) }, (_, level) => {
        const textures = new Set(levels.flatMap(p => p[level] ? [p[level].texture] : []));
        return [...textures].reduce((sum, texture) => sum + texture.image.data!.byteLength, 0);
      });
    }
    material.userData.fieldDetail.gpuBytes = gpuBytes;
    const shapeA = u.regionShapeA.value.clone(), shapeB = u.regionShapeB.value.clone(), step = u.regionStep.value;
    names.forEach((name, i) => { u[name].value = levels[i][Math.min(i === 1 ? detail.bi : detail.ai, levels[i].length - 1)].texture; });
    u.regionShapeA.value.set(...[...detail.a[detail.ai].size].reverse());
    u.regionShapeB.value.set(...[...detail.b[detail.bi].size].reverse());
    u.regionStep.value = detail.step; material.uniformsNeedUpdate = true;
    restore = () => {
      names.forEach((name, i) => { u[name].value = sources[i]; });
      u.regionShapeA.value.copy(shapeA); u.regionShapeB.value.copy(shapeB); u.regionStep.value = step;
    };
  };
  mesh.onAfterRender = () => { restore?.(); restore = undefined; };
}
