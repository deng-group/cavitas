/** Periodic box reductions of already prepared, immutable fields. Texture axes are x,y,z. */
export type FieldShape = readonly [number, number, number];
export type FieldValues = Uint8Array<ArrayBuffer> | Float32Array<ArrayBuffer>;
export interface FieldLevel { data: FieldValues; size: FieldShape; level: number }
export type FieldKind = "region" | "curve" | "scalar";
const cached = new WeakMap<FieldValues, Map<string, FieldLevel[]>>();

/** Every level's shape, read from the finest shape alone: each axis halved and rounded up until every axis is 1. */
export function pyramidShapes(size: FieldShape): FieldShape[] {
  const shapes: FieldShape[] = [size];
  while (size.some(n => n > 1)) {
    size = size.map(n => Math.max(1, Math.ceil(n / 2))) as [number, number, number];
    shapes.push(size);
  }
  return shapes;
}

/** Level zero is borrowed unchanged. The final odd pair wraps; larger region numbers win ties. */
export function fieldPyramid(data: FieldValues, size: FieldShape, kind: FieldKind): readonly FieldLevel[] {
  return fieldPyramidTo(data, size, kind, Infinity);
}

/**
 * Levels zero to `level` of `fieldPyramid`, built only as far as asked and kept for the next ask, so a field that is drawn at its
 * finest level (a played step's, at most zooms) never pays for the coarser ones.
 */
export function fieldPyramidTo(data: FieldValues, size: FieldShape, kind: FieldKind, level: number): readonly FieldLevel[] {
  const key = `${kind}/${size.join(",")}`;
  let levels = cached.get(data)?.get(key);
  if (!levels) {
    const channels = kind === "scalar" ? 1 : 4;
    if (size.some(n => !Number.isSafeInteger(n) || n < 1) || data.length !== channels * size[0] * size[1] * size[2]) {
      throw Error("Periodic field pyramid dimensions do not match its samples");
    }
    levels = [{ data, size, level: 0 }];
    let held = cached.get(data);
    if (!held) cached.set(data, held = new Map());
    held.set(key, levels);
  }
  try {
    while (levels.length - 1 < level && levels[levels.length - 1].size.some(n => n > 1)) levels.push(halved(levels[levels.length - 1], kind));
  } catch (error) {
    throw new Error("Cannot reserve the complete periodic field pyramid", { cause: error });
  }
  return levels;
}

function halved({ data, size, level }: FieldLevel, kind: FieldKind): FieldLevel {
  const channels = kind === "scalar" ? 1 : 4;
  const next = size.map(n => Math.max(1, Math.ceil(n / 2))) as [number, number, number];
  const count = channels * next[0] * next[1] * next[2];
  const reduced = data instanceof Float32Array ? new Float32Array(count) : new Uint8Array(count);
  const block = new Uint8Array(8);
  const sums = new Float64Array(channels);
  for (let z = 0; z < next[2]; z++) for (let y = 0; y < next[1]; y++) for (let x = 0; x < next[0]; x++) {
    const out = ((z * next[1] + y) * next[0] + x) * channels;
    sums.fill(0);
    let used = 0;
    for (let dz = 0; dz < Math.min(2, size[2]); dz++)
      for (let dy = 0; dy < Math.min(2, size[1]); dy++)
        for (let dx = 0; dx < Math.min(2, size[0]); dx++) {
          const at = ((((2 * z + dz) % size[2]) * size[1] + (2 * y + dy) % size[1]) * size[0] + (2 * x + dx) % size[0]) * channels;
          for (let c = 0; c < channels; c++) sums[c] += data[at + c];
          if (kind === "region") block[used] = data[at + 1];
          used++;
        }
    for (let c = 0; c < channels; c++) reduced[out + c] = data instanceof Float32Array ? sums[c] / used : Math.round(sums[c] / used);
    if (kind === "region") {
      let best = 0, votes = 0;
      for (let i = 0; i < used; i++) {
        let score = 0;
        for (let j = 0; j < used; j++) if (block[j] === block[i]) score++;
        if (score > votes || (score === votes && block[i] > best)) { best = block[i]; votes = score; }
      }
      reduced[out + 1] = best;
    }
  }
  return { data: reduced, size: next, level: level + 1 };
}
