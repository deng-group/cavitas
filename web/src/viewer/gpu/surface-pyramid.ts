import { fieldPyramidTo, type FieldKind } from "../field-pyramid";
import type { ResidentField, SurfaceEngine, SurfaceField } from "./surface-engine";

type Level = ResidentField & { size: SurfaceField["size"]; level: number };
interface Prepared { sources: SurfaceField[]; residents: ResidentField[]; levels: Level[] }
const cached = new WeakMap<SurfaceEngine, WeakMap<object, Map<string, Prepared>>>();

/**
 * The level `level` of `source`'s pyramid, resident on the card. Levels are built and reserved the first time a pane selects them and
 * stay resident with every level built before, so camera motion back and forth uploads nothing, and a field that is only ever drawn at
 * its finest level (each played step's, at most zooms) costs no coarser level at all.
 */
export function residentPyramid(engine: SurfaceEngine, source: SurfaceField, kind: FieldKind,
  keys: Set<object>, level: number): Level {
  let fields = cached.get(engine);
  if (!fields) cached.set(engine, fields = new WeakMap());
  let variants = fields.get(source.key);
  if (!variants) fields.set(source.key, variants = new Map());
  const variant = `${kind}/${source.name}/${source.size.join(",")}`;
  let prepared = variants.get(variant);
  if (!prepared) variants.set(variant, prepared = { sources: [], residents: [], levels: [] });
  if (source.data instanceof Uint32Array) throw Error("Categorical integer votes do not use a scalar field pyramid");
  if (prepared.sources.length <= level) {
    prepared.sources = fieldPyramidTo(source.data, source.size, kind, level).map(built => ({ ...source,
      key: built.level ? built.data : source.key, data: built.data, size: built.size, name: `${source.name} level ${built.level}` }));
  }
  prepared.sources.forEach((descriptor, at) => {
    keys.add(descriptor.key);
    const resident = engine.field(descriptor);
    if (prepared.residents[at] !== resident) {
      prepared.residents[at] = resident;
      prepared.levels[at] = { view: resident.view, high: resident.high, low: resident.low, size: descriptor.size, level: at };
    }
  });
  return prepared.levels[Math.min(level, prepared.levels.length - 1)];
}
