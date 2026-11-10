import type { VolumeDocument } from "../../types";
import { densityValues } from "../volume";
import { fieldPyramid, type FieldShape } from "../field-pyramid";
import { scalarRanges, scalarSpans } from "./density-ranges";
import type { SurfaceField } from "./surface-engine";
import { layerFieldRecords } from "../gl/density-adapter";

const cached = new WeakMap<VolumeDocument, ReturnType<typeof prepare>>();
function prepare(record: VolumeDocument) {
  const finest = record.grid!;
  let origin = [...record.origin ?? [0, 0, 0]];
  const data = densityValues(record), size: FieldShape = [finest[2], finest[1], finest[0]];
  const prepared = layerFieldRecords.has(record) ? [{ data, size, level: 0 }] : fieldPyramid(data, size, "scalar");
  return prepared.map((level, index, levels) => {
    const shape: FieldShape = [level.size[2], level.size[1], level.size[0]];
    if (index) {
      const previous = levels[index - 1].size;
      origin = origin.map((v, axis) => v + (previous[2 - axis] > 1 ? .5 / previous[2 - axis] : 0));
    }
    const ranges = scalarRanges(level.data as Float32Array<ArrayBuffer>, shape);
    const common = { volume: true, extrema: "none", version: 0 } as const;
    const sources: readonly SurfaceField[] = [
      { ...common, key: level.level ? level.data : record, data: level.data, size: level.size, format: "r32float", name: `density field level ${level.level}` },
      { ...common, key: ranges.voxelKey, data: ranges.voxels, size: level.size, format: "rg32float", name: `density voxel ranges level ${level.level}` },
      { ...common, key: ranges.brickKey, data: ranges.bricks, size: [ranges.size[2], ranges.size[1], ranges.size[0]], format: "rg32float", name: `density brick ranges level ${level.level}` },
    ];
    const spans = level.level ? scalarSpans(ranges, shape, origin, record.surfaces?.map(s => s.value) ?? []) : null;
    return { ...level, shape, origin, ranges, sources, spans };
  });
}

/** Original observations and export thresholds are borrowed unchanged; only drawing levels are averaged. */
export function densityPyramid(record: VolumeDocument): ReturnType<typeof prepare> {
  let held = cached.get(record);
  if (!held) { held = prepare(record); cached.set(record, held); }
  return held;
}
