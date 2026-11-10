import { fieldPyramid, type FieldKind } from "../field-pyramid";
import type { ResidentField, SurfaceEngine, SurfaceField } from "./surface-engine";

type Level = ResidentField & { size: SurfaceField["size"]; level: number };
interface Prepared { sources: SurfaceField[]; residents: ResidentField[]; levels: Level[] }
const cached = new WeakMap<SurfaceEngine, WeakMap<object, Map<string, Prepared>>>();

/** Reserve every level once, and retain all of them when only the selected binding changes. */
export function residentPyramid(engine: SurfaceEngine, source: SurfaceField, kind: FieldKind,
  keys: Set<object>): readonly Level[] {
  let fields = cached.get(engine);
  if (!fields) cached.set(engine, fields = new WeakMap());
  let variants = fields.get(source.key);
  if (!variants) fields.set(source.key, variants = new Map());
  const variant = `${kind}/${source.name}/${source.size.join(",")}`;
  let prepared = variants.get(variant);
  if (!prepared) {
    if (source.data instanceof Uint32Array) throw Error("Categorical integer votes do not use a scalar field pyramid");
    const sources = fieldPyramid(source.data, source.size, kind).map(level => ({ ...source,
      key: level.level ? level.data : source.key, data: level.data, size: level.size, name: `${source.name} level ${level.level}` }));
    variants.set(variant, prepared = { sources, residents: [], levels: [] });
  }
  prepared.sources.forEach((descriptor, level) => {
    keys.add(descriptor.key);
    const resident = engine.field(descriptor);
    if (prepared.residents[level] !== resident) {
      prepared.residents[level] = resident;
      prepared.levels[level] = { view: resident.view, high: resident.high, low: resident.low, size: descriptor.size, level };
    }
  });
  return prepared.levels;
}
