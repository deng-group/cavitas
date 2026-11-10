/** Resource ownership and C-order little-endian decoding: spec/engine/layers.md. */
import type { Source } from "../../core/source-types";
import type { LayerDescription } from "./schema";

export type Numeric = number[] | Float32Array | Float64Array | Int32Array | Uint32Array;
export type ResolvedResources = Map<string, Numeric>;
export function refuse(path: string, expected: string): never { throw Error(`layers.${path}: expected ${expected}`); }
export function base64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return btoa(text);
}
export async function resources(description: LayerDescription, source: Source | undefined, signal: AbortSignal): Promise<ResolvedResources> {
  const result: ResolvedResources = new Map();
  for (const [id, resource] of Object.entries(description.resources ?? {})) {
    signal.throwIfAborted();
    const path = `resources.${id}`;
    const bytes = resource.encoding === "base64" ? Uint8Array.from(atob(resource.data), c => c.charCodeAt(0))
      : source ? new Uint8Array(await source.read({ kind: "layer", id: resource.key }, signal))
        : refuse(path, "a Source serving this layer resource");
    const count = resource.shape.reduce((a, b) => a * b, 1), width = resource.dtype === "float64" ? 8 : 4;
    if (!Number.isSafeInteger(count) || count * width !== bytes.byteLength) refuse(path, `${count * width} bytes for dtype and shape`);
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))).map(b => b.toString(16).padStart(2, "0")).join("");
    if (hash !== resource.sha256) refuse(`${path}.sha256`, `digest ${hash} for the supplied bytes`);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const array = resource.dtype === "float64" ? new Float64Array(count) : resource.dtype === "float32" ? new Float32Array(count)
      : resource.dtype === "int32" ? new Int32Array(count) : new Uint32Array(count);
    for (let i = 0; i < count; i++) {
      array[i] = resource.dtype === "float64" ? view.getFloat64(i * width, true) : resource.dtype === "float32" ? view.getFloat32(i * width, true)
        : resource.dtype === "int32" ? view.getInt32(i * width, true) : view.getUint32(i * width, true);
      if (!Number.isFinite(array[i])) refuse(`${path}[${i}]`, "a finite number");
    }
    result.set(id, array);
    // Saved state owns its bytes, including when the live source disappears.
    description.resources![id] = { encoding: "base64", dtype: resource.dtype, shape: resource.shape, sha256: hash, data: base64(bytes) };
  }
  return result;
}

export function column(value: any, held: ResolvedResources, path: string, kind: "float" | "index" | "image" = "float"): Numeric {
  if (Array.isArray(value)) return value;
  const result = held.get(value?.resource);
  if (!result) refuse(path, "an inline array or an existing resource id");
  if (kind === "float" ? !(result instanceof Float32Array || result instanceof Float64Array)
    : kind === "index" ? !(result instanceof Uint32Array) : !(result instanceof Int32Array)) refuse(path, `a ${kind} array resource`);
  return result;
}
