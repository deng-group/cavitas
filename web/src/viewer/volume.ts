import type { VolumeDocument } from "../types";
import { blockFloats, blockValues } from "../document/codec";

/**
 * The density record as geometry for the card (`spec/rendering/volume-data.md`).
 *
 * Everything the record holds stands in the fundamental cell, fractional `[0, 1]³`, and is uploaded once a record. A
 * slid lattice window, a drawn cell's offset and the cut plane are the card's work (`gl/volume-layer.ts`): the
 * geometry is drawn at the lattice shifts `windowShifts` names and every fragment outside the window or past the plane
 * is dropped, so a drag moves nothing on the CPU and clipping is exact to the pixel.
 */

export type VolumeMode = "cloud" | "surface" | "contours";

/** Which modes a record can draw. */
export function volumeModes(record: VolumeDocument): VolumeMode[] {
  return ["cloud", ...(record.surfaces?.length ? ["surface" as const, "contours" as const] : [])];
}

/** A level's place among the record's fractions, outermost (lowest) 0 to innermost 1; a lone level is the innermost. */
export function levelRank(at: number, fractions: readonly number[]): number {
  if (fractions.length < 2) return 1;
  return fractions.filter((fraction) => fraction < fractions[at]).length / (fractions.length - 1);
}

/**
 * The fractional lattice shifts that cover the window starting at `origin` with copies of the fundamental cell: one
 * on an axis where the window starts on a whole cell, two where it starts inside one. At most eight.
 */
export function windowShifts(origin: readonly number[]): number[][] {
  let shifts: number[][] = [[]];
  for (let axis = 0; axis < 3; axis += 1) {
    const whole = Math.floor(origin[axis]);
    const steps = origin[axis] > whole ? [whole, whole + 1] : [whole];
    shifts = shifts.flatMap((shift) => steps.map((step) => [...shift, step]));
  }
  return shifts;
}

/**
 * Where geometry spanning fractional `[low, high]` of the fundamental cell lies once it is moved into the window that
 * starts at `origin`: the same span shifted by a whole cell where the window's face misses it, the whole window
 * along an axis where the face cuts through it.
 */
export function windowSpan(low: readonly number[], high: readonly number[], origin: readonly number[]): [number[], number[]] {
  const from: number[] = [];
  const to: number[] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    const whole = Math.floor(origin[axis]);
    const part = origin[axis] - whole;
    const shift = low[axis] >= part ? whole : high[axis] < part ? whole + 1 : null;
    from.push(shift === null ? origin[axis] : low[axis] + shift);
    to.push(shift === null ? origin[axis] + 1 : high[axis] + shift);
  }
  return [from, to];
}

/** The dots' sixteen-bit fractional coordinates. */
export function cloudSteps(record: VolumeDocument): Uint16Array {
  return blockValues(record.cloud.points) as Uint16Array;
}

/** Every surface level's triangles in one list, with each corner's normal and level rank. */
export function surfaceArrays(record: VolumeDocument): { positions: Float32Array; normals: Float32Array; levels: Float32Array } {
  const surfaces = record.surfaces ?? [];
  const fractions = surfaces.map((surface) => surface.fraction);
  const parts = surfaces.map((surface) => ({ positions: blockFloats(surface.positions), normals: blockFloats(surface.normals) }));
  const total = parts.reduce((sum, part) => sum + part.positions.length, 0);
  const positions = new Float32Array(total);
  const normals = new Float32Array(total);
  const levels = new Float32Array(total / 3);
  let at = 0;
  parts.forEach((part, index) => {
    positions.set(part.positions, at);
    normals.set(part.normals, at);
    levels.fill(levelRank(index, fractions), at / 3, (at + part.positions.length) / 3);
    at += part.positions.length;
  });
  return { positions, normals, levels };
}

/**
 * Every edge two triangles of one level share, as a quad the card keeps only where it is on that level's outline
 * from the camera (`gl/volume-layer.ts`): each of its six corners carries the edge's end it stands on and the other
 * end, which side of the edge it lies, both triangles' normals and the level's rank. Corners are welded by their
 * fractional place wrapped into the cell, so a surface cut at a cell face meets its periodic continuation there.
 */
export function outlineArrays(record: VolumeDocument, inverse: readonly number[][]): {
  ends: Float32Array; others: Float32Array; sides: Float32Array; normalsA: Float32Array; normalsB: Float32Array; levels: Float32Array;
} {
  const surfaces = record.surfaces ?? [];
  const fractions = surfaces.map((surface) => surface.fraction);
  const quads: { start: number[]; end: number[]; a: number[]; b: number[]; level: number }[] = [];
  surfaces.forEach((surface, index) => {
    const positions = blockFloats(surface.positions);
    const normals = blockFloats(surface.normals);
    const ids = new Map<string, number>();
    const corner = (at: number): number => {
      const key = [0, 1, 2].map((axis) => {
        const f = positions[at] * inverse[0][axis] + positions[at + 1] * inverse[1][axis] + positions[at + 2] * inverse[2][axis];
        return Math.round((f - Math.floor(f)) * 1e6) % 1e6;
      }).join(",");
      let id = ids.get(key);
      if (id === undefined) ids.set(key, (id = ids.size));
      return id;
    };
    const edges = new Map<string, { start: number[]; end: number[]; faces: number[][] }>();
    for (let triangle = 0; triangle < positions.length; triangle += 9) {
      const at = [triangle, triangle + 3, triangle + 6];
      const id = at.map(corner);
      if (id[0] === id[1] || id[1] === id[2] || id[0] === id[2]) continue;
      const face = [0, 1, 2].map((axis) => normals[at[0] + axis] + normals[at[1] + axis] + normals[at[2] + axis]);
      for (let k = 0; k < 3; k += 1) {
        const [p, q] = [at[k], at[(k + 1) % 3]];
        const [i, j] = [id[k], id[(k + 1) % 3]];
        const key = i < j ? `${i},${j}` : `${j},${i}`;
        let edge = edges.get(key);
        if (!edge) edges.set(key, (edge = { start: Array.from(positions.subarray(p, p + 3)), end: Array.from(positions.subarray(q, q + 3)), faces: [] }));
        edge.faces.push(face);
      }
    }
    const level = levelRank(index, fractions);
    for (const edge of edges.values()) {
      if (edge.faces.length === 2) quads.push({ start: edge.start, end: edge.end, a: edge.faces[0], b: edge.faces[1], level });
    }
  });
  const corners = quads.length * 6;
  const ends = new Float32Array(corners * 3), others = new Float32Array(corners * 3), sides = new Float32Array(corners);
  const normalsA = new Float32Array(corners * 3), normalsB = new Float32Array(corners * 3), levels = new Float32Array(corners);
  const layout: [boolean, number][] = [[false, -1], [true, -1], [true, 1], [false, -1], [true, 1], [false, 1]];
  quads.forEach((quad, at) => layout.forEach(([atEnd, side], k) => {
    const n = at * 6 + k;
    ends.set(atEnd ? quad.end : quad.start, n * 3);
    others.set(atEnd ? quad.start : quad.end, n * 3);
    sides[n] = atEnd ? -side : side;
    normalsA.set(quad.a, n * 3);
    normalsB.set(quad.b, n * 3);
    levels[n] = quad.level;
  }));
  return { ends, others, sides, normalsA, normalsB, levels };
}

const densityFields = new WeakMap<VolumeDocument, Float32Array<ArrayBuffer>>();
/** Decode the scalar grid once; camera and playback never allocate or decode grid bytes. */
export function densityValues(record: VolumeDocument): Float32Array<ArrayBuffer> {
  let values = densityFields.get(record);
  if (!values) { values = Float32Array.from(blockFloats(record.field!)); densityFields.set(record, values); }
  return values;
}

const densitySpans = new WeakMap<VolumeDocument, [number[], number[]][]>();
/** Conservative surface spans, prepared once from the export reference, never from a camera. */
export function densityBounds(record: VolumeDocument, inverse: readonly number[][]): [number[], number[]][] {
  let spans = densitySpans.get(record);
  if (!spans) {
    spans = record.surfaces!.map(surface => {
      const positions = blockFloats(surface.positions), low = [1, 1, 1], high = [0, 0, 0];
      for (let i = 0; i < positions.length; i += 3) for (let a = 0; a < 3; a++) {
        const f = positions[i] * inverse[0][a] + positions[i + 1] * inverse[1][a] + positions[i + 2] * inverse[2][a];
        low[a] = Math.min(low[a], f - 2e-5); high[a] = Math.max(high[a], f + 2e-5);
      }
      return positions.length ? [low, high] : [[0, 0, 0], [1, 1, 1]];
    });
    densitySpans.set(record, spans);
  }
  return spans;
}
