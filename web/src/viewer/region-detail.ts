import type { Data3DTexture, Matrix3, Matrix4, ShaderMaterial, Vector3 } from "three";
import { htmlBoot } from "../state/html-boot";
import { fieldCubes } from "./field-cubes";
import { fieldPyramidTo, pyramidShapes, type FieldShape } from "./field-pyramid";
import { fieldWalls, type Walls } from "./field-walls";
import { fieldLevel, projectedVoxel } from "./field-projection";
/** A level of a region texture's pyramid as the level choice reads it: its shape alone, so choosing never builds one. */
export interface LevelShape { size: FieldShape; level: number }
const storedBytes = new WeakMap<object, WeakMap<object, WeakMap<object, number[]>>>();
const shapesOf = new WeakMap<object, { key: string; levels: LevelShape[] }>();

function pyramidBytes(sources: readonly [object, readonly LevelShape[]][]): number[] {
  const [[a], [b], [curve]] = sources;
  let pairs = storedBytes.get(a);
  if (!pairs) storedBytes.set(a, pairs = new WeakMap());
  let curves = pairs.get(b);
  if (!curves) pairs.set(b, curves = new WeakMap());
  let bytes = curves.get(curve);
  if (!bytes) {
    bytes = [];
    for (let level = 0; level < Math.max(...sources.map(([, levels]) => levels.length)); level++) {
      const seen = new Set<object>(); let sum = 0;
      sources.forEach(([data, levels]) => {
        const sample = levels[level]; if (!sample || seen.has(data)) return;
        seen.add(data);
        sum += 4 * sample.size[0] * sample.size[1] * sample.size[2];
      });
      bytes.push(sum);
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

/** The widest a grid spacing may stand on the screen, in device pixels, for a march to look at the field once a spacing. */
const COARSE_SPACING = 9;

/**
 * How far a march steps where the field is held as cubes, over its own step of half a grid spacing: up to a whole spacing where one is small on the screen.
 *
 * A ray that passes through less of a body than a step may miss it, so a body's edge is drawn short of itself by at most the square of the step over eight times its radius there. The bodies' tightest rims have a radius of about three spacings, so while a spacing is `COARSE_SPACING` pixels a whole one costs an edge under half a pixel, and the step shrinks with the root of the zoom from there.
 */
function strideOver(spacing: number): number {
  return 2 * Math.min(1, Math.max(0.5, Math.sqrt(COARSE_SPACING / Math.max(spacing, 1e-9))));
}

/** Uses prepared source uniforms; drawing adapters never replace those sources. */
export function regionDetail(material: ShaderMaterial, modelView: Matrix4, projection: Matrix4,
  width: number, height: number, finest = false) {
  const u = material.uniforms;
  const a = regionLevels(u.regionFieldA.value), b = regionLevels(u.regionFieldB.value);
  const low = (u.regionLow.value as Vector3).toArray(), high = (u.regionHigh.value as Vector3).toArray();
  const exact = finest || material.userData.finestFields || htmlBoot("__CAVITAS_FIELD_DETAIL__") === false;
  const shapes = (levels: readonly LevelShape[]): FieldShape[] => levels.map(l => [l.size[2], l.size[1], l.size[0]]);
  const choose = (levels: readonly LevelShape[]) => fieldLevel(shapes(levels), u.toFrac.value as Matrix3, modelView, projection, width, height, low, high, exact);
  const ai = choose(a), bi = a[0].size.every((n, axis) => n === b[0].size[axis]) ? ai : choose(b), mix = u.regionMix.value as number;
  const dilation = (levels: readonly LevelShape[], index: number) => Math.min(...levels[0].size.map((n, axis) => n / levels[index].size[axis]));
  const factor = mix <= 0 ? dilation(a, ai) : mix >= 1 ? dilation(b, bi) : Math.min(dilation(a, ai), dilation(b, bi));
  const step = u.regionStep.value * factor;
  // A voxel's bound is the reach of its three axes on the screen together, a little over twice one spacing's.
  const voxel = exact ? Infinity : projectedVoxel(shapes(mix >= 1 ? b : a)[mix >= 1 ? bi : ai], u.toFrac.value as Matrix3, modelView, projection, width, height, low, high);
  const result = { a, b, ai, bi, factor, step, stride: step * strideOver(voxel / 2.2) };
  const sources = (["regionFieldA", "regionFieldB", "regionCurve"] as const).map(name => [(u[name].value as Data3DTexture).image.data as object, regionLevels(u[name].value)] as [object, readonly LevelShape[]]);
  const bytes = pyramidBytes(sources);
  material.userData.fieldDetail = { kind: u.regionInvert.value ? "channels" : "regions", levels: [ai, bi],
    shapes: [a[ai].size, b[bi].size], bytes, cpuBytes: bytes, gpuBytes: bytes };
  return result;
}

/**
 * The one field a set of regions is marched through at the level `detail` chose, its RGBA bytes with its cubes (`field-cubes.ts`) and its walls (`field-walls.ts`), or null where no one field is: a played step's four frames or two frames blended, a cell hidden, or walls the moving framework carries. `window.__CAVITAS_REGION_CUBES__ = false` reads the field itself for everything instead, for a comparison.
 */
export function regionCubes(material: ShaderMaterial, detail: ReturnType<typeof regionDetail>): { field: Uint8Array<ArrayBuffer>; cubes: Uint32Array<ArrayBuffer>; walls: Walls; size: FieldShape } | null {
  const u = material.uniforms;
  const mix = u.regionMix.value as number;
  const moved = u.regionWarpScale.value as Vector3;
  if (u.regionCurved.value > 0.5 || (mix > 0 && mix < 1) || u.regionHoles.value || moved.x + moved.y + moved.z > 0 || htmlBoot("__CAVITAS_REGION_CUBES__") === false) return null;
  const source = u[mix >= 1 ? "regionFieldB" : "regionFieldA"].value as Data3DTexture;
  const { data, width, height, depth } = source.image;
  const level = mix >= 1 ? detail.bi : detail.ai;
  const levels = fieldPyramidTo(data as Uint8Array<ArrayBuffer>, [width, height, depth], "region", level);
  const held = levels[Math.min(level, levels.length - 1)];
  const field = held.data as Uint8Array<ArrayBuffer>;
  return { field, cubes: fieldCubes(field, held.size), walls: fieldWalls(field, held.size, u.toFrac.value as Matrix3, u.regionInvert.value > 0.5), size: held.size };
}
