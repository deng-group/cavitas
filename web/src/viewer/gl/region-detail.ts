import { Matrix4, Vector4, type Mesh, type ShaderMaterial } from "three";
import { channels } from "../../lib/color";
import type { RegionOutline } from "./region-outline";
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
    // The crease line is the outline's: its width in device pixels as the outline pass reads it (gl/region-outline.ts), its colour and its opacity.
    const outline = material.userData.regionOutline as RegionOutline | null | undefined;
    u.regionCrease.value = 0;
    if (outline?.creases) {
      const cssHeight = (camera.userData.cssHeight as number | undefined) ?? 0;
      const density = cssHeight > 0 ? viewport.w / cssHeight : renderer.getPixelRatio();
      u.regionCrease.value = Math.max(0.75, (outline.width * density) / 2);
    }
    const rgb = outline?.color ? channels(outline.color) : null;
    (u.regionLine.value as Vector4).set(rgb ? rgb[0] / 255 : 0, rgb ? rgb[1] / 255 : 0, rgb ? rgb[2] / 255 : 0, rgb ? 1 : 0);
    u.regionLineOpacity.value = outline?.opacity ?? 1;
    const detail = regionDetail(material, modelView, camera.projectionMatrix, viewport.z, viewport.w, Boolean(camera.userData.finestFields));
    const names = ["regionFieldA", "regionFieldB", "regionCurve"];
    const sources = names.map(name => u[name].value);
    const levels = sources.map((source, i) => reserveRegionPyramid(renderer, source, i === 2 ? "curve" : "region", i === 1 ? detail.bi : detail.ai));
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
