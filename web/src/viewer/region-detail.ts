import type { Data3DTexture, Matrix3, Matrix4, ShaderMaterial, Vector3 } from "three";
import { htmlBoot } from "../state/html-boot";
import { fieldPyramid, type FieldKind, type FieldLevel } from "./field-pyramid";
import { fieldLevel } from "./field-projection";
import { SURFACE_BRICK } from "./gpu/surface-bricks";
interface Storage { cpu: number[]; gpu: number[] }
const storedBytes = new WeakMap<object, WeakMap<object, WeakMap<object, Storage>>>();

function pyramidBytes(a: readonly FieldLevel[], b: readonly FieldLevel[], curve: readonly FieldLevel[]): Storage {
  let pairs = storedBytes.get(a);
  if (!pairs) storedBytes.set(a, pairs = new WeakMap());
  let curves = pairs.get(b);
  if (!curves) pairs.set(b, curves = new WeakMap());
  let bytes = curves.get(curve);
  if (!bytes) {
    const pyramids = [a, b, curve];
    bytes = { cpu: [], gpu: [] };
    for (let level = 0; level < Math.max(...pyramids.map(p => p.length)); level++) {
      const seen = new Set<object>(); let cpu = 0, gpu = 0;
      pyramids.forEach((p, index) => {
        const sample = p[level]; if (!sample || seen.has(sample.data)) return;
        seen.add(sample.data); cpu += sample.data.byteLength;
        gpu += sample.data.byteLength + sample.size.reduce((n, axis) => n * Math.ceil(axis / SURFACE_BRICK), 1) * (index === 2 ? 8 : 1);
      });
      bytes.cpu.push(cpu); bytes.gpu.push(gpu);
    }
    curves.set(curve, bytes);
  }
  return bytes;
}

export function regionLevels(texture: Data3DTexture, kind: FieldKind): readonly FieldLevel[] {
  const { data, width, height, depth } = texture.image;
  return fieldPyramid(data as Uint8Array<ArrayBuffer>, [width, height, depth], kind);
}

/** Uses prepared source uniforms; drawing adapters never replace those sources. */
export function regionDetail(material: ShaderMaterial, modelView: Matrix4, projection: Matrix4,
  width: number, height: number, finest = false) {
  const u = material.uniforms;
  const a = regionLevels(u.regionFieldA.value, "region"), b = regionLevels(u.regionFieldB.value, "region");
  const low = (u.regionLow.value as Vector3).toArray(), high = (u.regionHigh.value as Vector3).toArray();
  const exact = finest || material.userData.finestFields || htmlBoot("__CAVITAS_FIELD_DETAIL__") === false;
  const choose = (levels: readonly FieldLevel[]) => fieldLevel(levels.map(l => [l.size[2], l.size[1], l.size[0]]),
    u.toFrac.value as Matrix3, modelView, projection, width, height, low, high, exact);
  const ai = choose(a), bi = a[0].size.every((n, axis) => n === b[0].size[axis]) ? ai : choose(b), mix = u.regionMix.value as number;
  const dilation = (levels: readonly FieldLevel[], index: number) => Math.min(...levels[0].size.map((n, axis) => n / levels[index].size[axis]));
  const factor = mix <= 0 ? dilation(a, ai) : mix >= 1 ? dilation(b, bi) : Math.min(dilation(a, ai), dilation(b, bi));
  const result = { a, b, ai, bi, factor, step: u.regionStep.value * factor };
  const bytes = pyramidBytes(a, b, regionLevels(u.regionCurve.value, "curve"));
  material.userData.fieldDetail = { kind: u.regionInvert.value ? "channels" : "regions", levels: [ai, bi],
    shapes: [a[ai].size, b[bi].size], bytes: bytes.cpu, cpuBytes: bytes.cpu, gpuBytes: bytes.gpu };
  return result;
}
