import type { Rows } from "../rows";
import type { RowSet } from "./detail-context";

export interface PreparedRows {
  length: number;
  texels?: Float32Array;
  sectors?: Float32Array;
  widest?: number;
  /** The area of the squares these rows are drawn in, Å² (`footprintOf`, gl/instances.ts). */
  footprint?: number;
  coverage?: { radii: Float64Array; upTo: Uint32Array; list: Float32Array };
  detail?: Pick<RowSet, "brickOf" | "start" | "perBrick" | "site" | "radius" | "alpha">;
}
const prepared = new WeakMap<object, PreparedRows>();
export function preparationOf(rows: Rows<unknown>): PreparedRows {
  let known = prepared.get(rows);
  if (!known) prepared.set(rows, known = { length: rows.length });
  return known;
}
export function preparedRows<T>(value: PreparedRows): Rows<T> {
  const rows: Rows<T> = { length: value.length, forEach() { throw new Error("cavitas: prepared rows must be read from their columns"); } };
  prepared.set(rows, value);
  return rows;
}
