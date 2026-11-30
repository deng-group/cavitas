import type { Data3DTexture, Matrix3, Matrix4, ShaderMaterial, Vector3 } from "three";
import { htmlBoot } from "../state/html-boot";
import { pyramidShapes, type FieldShape } from "./field-pyramid";
import { fieldLevel } from "./field-projection";
import { SURFACE_BRICK } from "./gpu/surface-bricks";
interface Storage { cpu: number[]; gpu: number[] }
/** A level of a region texture's pyramid as the level choice reads it: its shape alone, so choosing never builds one. */
export interface LevelShape { size: FieldShape; level: number }
const storedBytes = new WeakMap<object, WeakMap<object, WeakMap<object, Storage>>>();
const shapesOf = new WeakMap<object, { key: string; levels: LevelShape[] }>();

function pyramidBytes(sources: readonly [object, readonly LevelShape[]][]): Storage {
  const [[a], [b], [curve]] = sources;
  let pairs = storedBytes.get(a);
  if (!pairs) storedBytes.set(a, pairs = new WeakMap());
  let curves = pairs.get(b);
  if (!curves) pairs.set(b, curves = new WeakMap());
  let bytes = curves.get(curve);
  if (!bytes) {
    bytes = { cpu: [], gpu: [] };
    for (let level = 0; level < Math.max(...sources.map(([, levels]) => levels.length)); level++) {
      const seen = new Set<object>(); let cpu = 0, gpu = 0;
      sources.forEach(([data, levels], index) => {
        const sample = levels[level]; if (!sample || seen.has(data)) return;
        seen.add(data);
        const samples = 4 * sample.size[0] * sample.size[1] * sample.size[2];
        cpu += samples;
        gpu += samples + sample.size.reduce((n, axis) => n * Math.ceil(axis / SURFACE_BRICK), 1) * (index === 2 ? 8 : 1);
      });
      bytes.cpu.push(cpu); bytes.gpu.push(gpu);
    }
    curves.set(curve, bytes);
  }
  return bytes;
}

/** The shapes of every level of `texture`'s pyramid, read from its size alone. */
export function regionLevels(texture: Data3DTexture): readonly LevelShape[] {
  const { width, height, depth } = texture.image;
  const data = texture.image.data as object;
  const key = `${width},${height},${depth}`;
  const known = shapesOf.get(data);
  if (known?.key === key) return known.levels;
  const levels = pyramidShapes([width, height, depth]).map((size, level) => ({ size, level }));
  shapesOf.set(data, { key, levels });
  return levels;
}

/** Uses prepared source uniforms; drawing adapters never replace those sources. */
export function regionDetail(material: ShaderMaterial, modelView: Matrix4, projection: Matrix4,
  width: number, height: number, finest = false) {
  const u = material.uniforms;
  const a = regionLevels(u.regionFieldA.value), b = regionLevels(u.regionFieldB.value);
  const low = (u.regionLow.value as Vector3).toArray(), high = (u.regionHigh.value as Vector3).toArray();
  const exact = finest || material.userData.finestFields || htmlBoot("__CAVITAS_FIELD_DETAIL__") === false;
  const choose = (levels: readonly LevelShape[]) => fieldLevel(levels.map(l => [l.size[2], l.size[1], l.size[0]]),
    u.toFrac.value as Matrix3, modelView, projection, width, height, low, high, exact);
  const ai = choose(a), bi = a[0].size.every((n, axis) => n === b[0].size[axis]) ? ai : choose(b), mix = u.regionMix.value as number;
  const dilation = (levels: readonly LevelShape[], index: number) => Math.min(...levels[0].size.map((n, axis) => n / levels[index].size[axis]));
  const factor = mix <= 0 ? dilation(a, ai) : mix >= 1 ? dilation(b, bi) : Math.min(dilation(a, ai), dilation(b, bi));
  const result = { a, b, ai, bi, factor, step: u.regionStep.value * factor };
  const sources = (["regionFieldA", "regionFieldB", "regionCurve"] as const).map(name => [(u[name].value as Data3DTexture).image.data as object, regionLevels(u[name].value)] as [object, readonly LevelShape[]]);
  const bytes = pyramidBytes(sources);
  material.userData.fieldDetail = { kind: u.regionInvert.value ? "channels" : "regions", levels: [ai, bi],
    shapes: [a[ai].size, b[bi].size], bytes: bytes.cpu, cpuBytes: bytes.cpu, gpuBytes: bytes.gpu };
  return result;
}
