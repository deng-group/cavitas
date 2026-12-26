/** Resource ownership and C-order little-endian decoding: spec/engine/layers.md, Arrays. */
import type { Source } from "../../core/source-types";
import { digestOf } from "./sha256";

const DTYPES = { float32: Float32Array, float64: Float64Array, int32: Int32Array, uint32: Uint32Array } as const;
export type Dtype = keyof typeof DTYPES;
export type Typed = Float32Array | Float64Array | Int8Array | Uint8Array | Uint8ClampedArray | Int16Array | Uint16Array | Int32Array | Uint32Array;
export type Numeric = readonly number[] | Typed;
export type ColumnKind = "float" | "index" | "image";
export const isTyped = (value: unknown): value is Typed => ArrayBuffer.isView(value) && !(value instanceof DataView);
/** Refuse a field by its path: what it should be, and what it is. */
export function refuse(path: string, expected: string, got?: unknown): never { throw Error(`layers.${path}: expected ${expected}${got === undefined ? "" : `, not ${got}`}`); }
/** Refuse a column that holds another number of values than `count`, or one that fails `test`, naming the number or the first that fails. */
export function fitting(values: Numeric, count: number, path: string, expected: string, test?: (value: number) => boolean): void {
  if (values.length !== count) refuse(path, expected, `${values.length} for ${count}`);
  if (test) for (let index = 0; index < count; index++) if (!test(values[index])) refuse(path, expected, `${values[index]} at ${index}`);
}

export interface Resource { encoding: "base64" | "source"; dtype: Dtype; shape: readonly number[]; sha256?: string; data?: string; key?: string }
export const sizeOf = (shape: readonly number[]): number => shape.reduce((product, size) => product * size, 1);

export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return btoa(text);
}
const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;
/** `count` values of a dtype out of raw little-endian bytes. */
export function decoded(bytes: Uint8Array, dtype: Dtype, count: number, path: string): Typed {
  const Kind = DTYPES[dtype], width = Kind.BYTES_PER_ELEMENT;
  if (!Number.isSafeInteger(count) || count * width !== bytes.byteLength) refuse(path, `${count * width} bytes for dtype and shape`, bytes.byteLength);
  const own = bytes.slice();
  if (!littleEndian) for (let at = 0; at < own.length; at += width) own.subarray(at, at + width).reverse();
  return finite(new Kind(own.buffer, 0, count), path);
}
const known = new WeakSet<object>();
/** `values`, every one of them a finite number; an array is read through once. */
export function finite<T extends Numeric>(values: T, path: string): T {
  if (known.has(values)) return values;
  for (let index = 0; index < values.length; index++) if (!Number.isFinite(values[index])) refuse(`${path}.${index}`, "a finite number", values[index]);
  if (isTyped(values)) known.add(values);
  return values;
}

/** A named resource's whole array, its bytes checked against the digest it declares. */
export async function resourceArray(resource: Resource, source: Source | undefined, signal: AbortSignal, path: string): Promise<Typed> {
  signal.throwIfAborted();
  const bytes = resource.encoding === "base64" ? Uint8Array.from(atob(resource.data!), c => c.charCodeAt(0))
    : source ? new Uint8Array(await source.read({ kind: "layer", id: resource.key! }, signal)) : refuse(path, "a Source serving this layer resource");
  const digest = resource.sha256 && await digestOf(bytes);
  if (digest && digest !== resource.sha256) refuse(`${path}.sha256`, `digest ${digest} for the supplied bytes`);
  return decoded(bytes, resource.dtype, sizeOf(resource.shape), path);
}

/** A column's numbers, fit for what they are used as; `held` holds the description's named resources. */
export function column(value: any, held: ReadonlyMap<string, Numeric>, path: string, kind: ColumnKind = "float"): Numeric {
  if (Array.isArray(value) || isTyped(value)) return kind === "float" ? finite(value, path) : whole(value, path, kind);
  const result = held.get(value?.resource);
  if (!result) refuse(path, "an inline array or an existing resource id", JSON.stringify(value?.resource ?? value));
  if (kind === "float" ? !(result instanceof Float32Array || result instanceof Float64Array)
    : kind === "index" ? !(result instanceof Uint32Array) : !(result instanceof Int32Array)) refuse(path, `a ${kind} array resource`, result.constructor.name);
  return result;
}
const wholes = new WeakMap<object, ColumnKind>();
function whole(values: Numeric, path: string, kind: ColumnKind): Numeric {
  if (values instanceof Uint32Array || kind === "image" && values instanceof Int32Array || wholes.get(values) === kind) return values;
  for (let index = 0; index < values.length; index++) if (!Number.isSafeInteger(values[index]) || kind === "index" && values[index] < 0) refuse(`${path}.${index}`, kind === "index" ? "an index" : "an integer", values[index]);
  if (isTyped(values)) wholes.set(values, kind);
  return values;
}
/** An array as its column is written in a saved layer: float32 or float64, uint32 for indices, int32 for lattice shifts. */
export function written(values: Typed, kind: ColumnKind): { array: Typed; dtype: Dtype } {
  if (kind === "index") return { array: values instanceof Uint32Array ? values : Uint32Array.from(values), dtype: "uint32" };
  if (kind === "image") return { array: values instanceof Int32Array ? values : Int32Array.from(values), dtype: "int32" };
  if (values instanceof Float32Array) return { array: values, dtype: "float32" };
  return { array: values instanceof Float64Array ? values : Float64Array.from(values), dtype: "float64" };
}
