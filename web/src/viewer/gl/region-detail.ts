import { ByteType, Data3DTexture, LinearFilter, Matrix4, NearestFilter, RedFormat, RepeatWrapping, RGBAFormat, RGIntegerFormat, UnsignedByteType, UnsignedIntType, Vector4, type Mesh, type ShaderMaterial } from "three";
import { channels } from "../../lib/color";
import type { RegionOutline } from "./region-outline";
import { fieldReds } from "../field-cubes";
import { regionCubes, regionDetail } from "../region-detail";
import { reserveRegionPyramid } from "./region-pyramid";
import type { RegionLevel } from "./region-pyramid";

const viewport = new Vector4(), modelView = new Matrix4();
/** What a draw whose field has no cubes and no walls binds in their place. */
const noCubes = cubeTexture(new Uint32Array(2), [1, 1, 1]);
const noWalls = filteredTexture(new Uint8Array(1), [1, 1, 1]);
/** Each field's cubes, its walls, and the field alone out of its RGBA bytes, by their bytes; let go with the texture they were read from. */
const made = new WeakMap<ArrayBufferView, Data3DTexture>();
function heldTexture<Data extends ArrayBufferView>(data: Data, source: Data3DTexture, make: (data: Data) => Data3DTexture): Data3DTexture {
  let texture = made.get(data);
  if (!texture) {
    const fresh = make(data);
    source.addEventListener("dispose", () => { fresh.dispose(); made.delete(data); });
    made.set(data, texture = fresh);
  }
  return texture;
}

function cubeTexture(data: Uint32Array<ArrayBuffer>, [width, height, depth]: readonly [number, number, number]): Data3DTexture {
  const texture = new Data3DTexture(data, width, height, depth);
  texture.format = RGIntegerFormat;
  texture.type = UnsignedIntType;
  texture.internalFormat = "RG32UI";
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

/** Unsigned bytes are one a sample, signed ones four. */
function filteredTexture(data: Uint8Array<ArrayBuffer> | Int8Array<ArrayBuffer>, [width, height, depth]: readonly [number, number, number]): Data3DTexture {
  const texture = new Data3DTexture(data, width, height, depth);
  const signed = data instanceof Int8Array;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.format = signed ? RGBAFormat : RedFormat;
  texture.type = signed ? ByteType : UnsignedByteType;
  texture.internalFormat = signed ? "RGBA8_SNORM" : "R8";
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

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
    const held = regionCubes(material, detail);
    const names = ["regionFieldA", "regionFieldB", "regionCurve"];
    const sources = names.map(name => u[name].value);
    const marched = sources[u.regionMix.value >= 1 ? 1 : 0] as Data3DTexture;
    u.regionCubed.value = held ? 1 : 0;
    u.regionStride.value = detail.stride;
    u.regionCubes.value = held ? heldTexture(held.cubes, marched, data => cubeTexture(data, held.size)) : noCubes;
    u.regionWalls.value = held ? heldTexture(held.walls.bytes, marched, data => filteredTexture(data, held.size)) : noWalls;
    u.regionSteepest.value = held?.walls.steepest ?? 0;
    // The channels' solid reads neither numbers nor shares, so where one field is marched it is held alone, a byte a sample.
    const alone = held && u.regionInvert.value > 0.5 ? heldTexture(fieldReds(held.field), marched, data => filteredTexture(data, held.size)) : null;
    const levels = alone ? names.map(() => [{ data: held!.field, size: held!.size, level: 0, texture: alone }])
      : sources.map((source, i) => reserveRegionPyramid(renderer, source, i === 2 ? "curve" : "region", i === 1 ? detail.bi : detail.ai));
    if (levels.some((p, i) => p[p.length - 1].texture !== tables[i]?.[tables[i].length - 1].texture)) {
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
