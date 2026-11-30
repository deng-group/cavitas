/**
 * Atom rows of a repeat kept on the card once a base row (`spec/rendering/webgpu.md`, "Repeated rows").
 *
 * A repeat's atom rows (`ATOM_TEXELS` vec4s a row: site and offset, radius and colour, alpha, veil and sectors) come
 * base-major: each base row's copies one after another, alike in everything but the offset, which differs from the
 * first copy's by the same lattice translation for every base row. Such rows go to the card as the translations, one
 * vec4 a copy, then the base rows, and `atomTexel` reads a row back; a row whose offset is not its base's plus the
 * translation within a few f32 steps of the terms summed keeps the rows as they are. A decoded offset is the f32 sum of the two, as the card
 * adds them, so it may differ from the row's own by those steps.
 */
import { ATOM_TEXELS } from "../gl/instances";

/** Rows under this many are sent as they are. */
const LEAST_ROWS = 4096;
/** How many f32 steps of the offset a decoded row may stand from the row's own. */
const STEPS = 4;

const FLOATS = ATOM_TEXELS * 4;

/** Within a few f32 steps of the larger of the terms summed, where the sum's rounding lies. */
const within = (decoded: number, own: number, base: number, shift: number): boolean =>
  Math.abs(decoded - own) <= STEPS * 2 ** -23 * Math.max(Math.abs(own), Math.abs(base), Math.abs(shift), 1);

/** The rows as copies of base rows: how many copies a base row has, and the compact data; null where they are not. */
export function copiesOf(data: Float32Array): { copies: number; compact: Float32Array } | null {
  const total = Math.floor(data.length / FLOATS);
  if (total < LEAST_ROWS) return null;
  const sameButOffset = (row: number, base: number): boolean => {
    const at = row * FLOATS, from = base * FLOATS;
    if (data[at] !== data[from]) return false;
    for (let float = 4; float < FLOATS; float += 1) if (data[at + float] !== data[from + float]) return false;
    return true;
  };
  let copies = 1;
  while (copies < total && sameButOffset(copies, 0)) copies += 1;
  if (copies < 2) return null;
  const translations = new Float32Array(copies * 4);
  for (let copy = 0; copy < copies; copy += 1) {
    for (let axis = 0; axis < 3; axis += 1) translations[copy * 4 + axis] = Math.fround(data[copy * FLOATS + 1 + axis] - data[1 + axis]);
  }
  let bases = 0;
  for (; (bases + 1) * copies <= total; bases += 1) {
    const base = bases * copies;
    let blank = true;
    for (let float = 0; float < FLOATS && blank; float += 1) blank = data[base * FLOATS + float] === 0;
    if (blank) break;
    for (let copy = 0; copy < copies; copy += 1) {
      const row = base + copy;
      if (!sameButOffset(row, base)) return null;
      for (let axis = 0; axis < 3; axis += 1) {
        const from = data[base * FLOATS + 1 + axis], shift = translations[copy * 4 + axis];
        if (!within(Math.fround(from + shift), data[row * FLOATS + 1 + axis], from, shift)) return null;
      }
    }
  }
  if (bases * copies < LEAST_ROWS) return null;
  for (let float = bases * copies * FLOATS; float < data.length; float += 1) if (data[float] !== 0) return null;
  const compact = new Float32Array(copies * 4 + bases * FLOATS);
  compact.set(translations, 0);
  for (let base = 0; base < bases; base += 1) {
    compact.set(data.subarray(base * copies * FLOATS, (base * copies + 1) * FLOATS), copies * 4 + base * FLOATS);
  }
  return { copies, compact };
}

/** The rows `copiesOf` made compact, laid out again at `length` floats, each offset as the card decodes it. */
export function expandCopies(compact: Float32Array, copies: number, length: number): Float32Array {
  const data = new Float32Array(length);
  const bases = (compact.length - copies * 4) / FLOATS;
  for (let base = 0; base < bases; base += 1) {
    const from = copies * 4 + base * FLOATS;
    for (let copy = 0; copy < copies; copy += 1) {
      const at = (base * copies + copy) * FLOATS;
      data.set(compact.subarray(from, from + FLOATS), at);
      for (let axis = 0; axis < 3; axis += 1) data[at + 1 + axis] = Math.fround(compact[from + 1 + axis] + compact[copy * 4 + axis]);
    }
  }
  return data;
}

/**
 * An atom row's texel `t`, its offset decoded where the group's rows are copies (`Group.copies`), or rebuilt where they
 * are the engine's row store (`gpu/row-store-wgsl.ts`); reads `rows` and `group`.
 */
export const ATOM_TEXEL = /* wgsl */ `
fn atomTexel(row: u32, t: u32) -> vec4f {
  if (engineRows()) { return engineAtomTexel(row, t); }
  let copies = group.copies;
  if (copies == 0u) { return rows[row * ${ATOM_TEXELS}u + t]; }
  let texel = rows[copies + (row / copies) * ${ATOM_TEXELS}u + t];
  if (t != 0u) { return texel; }
  return vec4f(texel.x, texel.yzw + rows[row % copies].xyz);
}
`;
