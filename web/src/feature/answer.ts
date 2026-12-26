/** What a feature's Python answered, out of the bytes it came in (`spec/engine/workers.md`). */
import type { ComputeArray, ComputeResult } from "./types";

const KINDS = { "<f4": Float32Array, "<f8": Float64Array, "<i4": Int32Array, "<u4": Uint32Array } as const;

/** A `.npy` file as a typed array of its own and its shape. */
export function readNpy(bytes: Uint8Array): ComputeArray {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 10 || view.getUint32(0) !== 0x934e554d) throw new Error("cavitas: these bytes are no .npy file");
  const wide = bytes[6] > 1;
  const start = (wide ? 12 : 10) + (wide ? view.getUint32(8, true) : view.getUint16(8, true));
  const header = new TextDecoder().decode(bytes.subarray(wide ? 12 : 10, start));
  const kind = /'descr': '([^']+)'/.exec(header)?.[1] as keyof typeof KINDS;
  const shape = /'shape': \(([^)]*)\)/.exec(header)?.[1].split(",").filter((size) => size.trim()).map(Number);
  if (!KINDS[kind] || !shape || header.includes("'fortran_order': True")) throw new Error(`cavitas: a page does not read this .npy file: ${header.trim()}`);
  return { data: new KINDS[kind](bytes.slice(start).buffer), shape };
}

/** `layers` with each array where its name stands. */
export function withArrays(layers: unknown, arrays: Record<string, ComputeArray>): ComputeResult["layers"] {
  const placed = (value: unknown): unknown => {
    if (!value || typeof value !== "object") return value;
    if (Array.isArray(value)) return value.map(placed);
    const name = (value as { $array?: string }).$array;
    return name !== undefined && arrays[name] ? arrays[name].data : Object.fromEntries(Object.entries(value).map(([key, held]) => [key, placed(held)]));
  };
  return placed(layers) as ComputeResult["layers"];
}

type Places = Record<string, [start: number, length: number]>;

/** An answer that came as one block: a length, a JSON text, and the `.npy` files it places (`rust/cavitas-desktop/src/feature_host`). */
export function readComputeAnswer(block: ArrayBuffer): ComputeResult {
  const length = new DataView(block).getUint32(0, true);
  const { values, layers, arrays, layerArrays } = JSON.parse(new TextDecoder().decode(new Uint8Array(block, 4, length))) as
    { values: ComputeResult["values"]; layers: unknown; arrays: Places; layerArrays: Places };
  const files = Math.ceil((4 + length) / 64) * 64;
  const read = (places: Places) => Object.fromEntries(Object.entries(places).map(([name, [start, size]]) => [name, readNpy(new Uint8Array(block, files + start, size))]));
  return { values, arrays: read(arrays), layers: withArrays(layers, read(layerArrays)) };
}
