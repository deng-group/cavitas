import type { Block } from "../document/codec";
import type { Source } from "./source-types";
export interface ScenePieces {
  token: string;
  urls: string[];
  rows: number;
  pages: number;
  bytes: number;
}
const ARRAYS = { u8: Uint8Array, u16: Uint16Array, u32: Uint32Array, i32: Int32Array, f32: Float32Array, f64: Float64Array } as const;

/** Pages asked for at once: enough to keep the kernel's gzip and the network busy, few enough to hold little. */
const IN_FLIGHT = 6;

interface Fetched {
  block: Block;
  values: Block["values"] & object;
  perRow: number;
}

/** Every block of `document` that names a piece, with the collection it is in. */
export function blocksOf(document: Record<string, unknown>): { block: Block; collection: string }[] {
  const found: { block: Block; collection: string }[] = [];
  const visit = (value: unknown, collection: string, depth: number): void => {
    if (typeof value !== "object" || value === null || ArrayBuffer.isView(value) || depth > 3) return;
    if ("dtype" in value && (value as Block).piece !== undefined) {
      found.push({ block: value as Block, collection });
      return;
    }
    for (const inner of Object.values(value)) visit(inner, collection, depth + 1);
  };
  for (const collection of ["sites", "bonds", "crossBonds", "metalSites", "periodicContext", "polyhedra"]) visit(document[collection], collection, 0);
  return found;
}

/** Read paged columns through any Source, including a Node disk source. Mutates the wire blocks, not their formats. */
export async function loadDocumentPieces(document: Record<string, unknown> & { pieces: ScenePieces }, source: Source, signal = new AbortController().signal): Promise<void> {
  return fetchDocumentPieces(document, (path, signal) => source.read({ kind: "scene-page", id: path.slice(6) }, signal), signal);
}
/** `received` is told the bytes in so far after each page, of the record's `bytes`. */
export async function fetchDocumentPieces(document: Record<string, unknown> & { pieces: ScenePieces }, fetchPiece: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>, signal?: AbortSignal,
  received?: (bytes: number) => void): Promise<void> {
  const { rows } = document.pieces;
  if (!Number.isSafeInteger(rows) || rows < 1) throw new Error(`cavitas: scene page rows is ${rows}; export the scene again with a positive page size.`);
  const blocks = blocksOf(document).map(({ block }): Fetched => {
    const total = block.shape.reduce((product, size) => product * size, 1);
    const Kind = ARRAYS[block.dtype];
    return { block, values: new Kind(total), perRow: total / Math.max(block.shape[0], 1) };
  });
  const pages = blocks.flatMap((fetched) =>
    Array.from({ length: Math.ceil(fetched.block.shape[0] / rows) }, (_, page) => ({ fetched, page })),
  );
  const controller = new AbortController();
  signal?.throwIfAborted();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  let next = 0, arrived = 0;
  const worker = async (): Promise<void> => {
    while (next < pages.length) {
      const { fetched, page } = pages[next++];
      const bytes = await fetchPiece(`scene/${fetched.block.piece}/${page}`, controller.signal);
      if (!bytes) {
        controller.abort();
        throw new Error(`cavitas: page ${page} of column ${fetched.block.piece} (scene/${fetched.block.piece}/${page}) did not arrive; supply the Source matching this scene or export it again.`);
      }
      const pageRows = Math.min(rows, fetched.block.shape[0] - page * rows);
      place(fetched, page * rows * fetched.perRow, pageRows * fetched.perRow, new Uint8Array(bytes));
      received?.((arrived += bytes.byteLength));
    }
  };
  try { await Promise.all(Array.from({ length: Math.min(IN_FLIGHT, pages.length) }, worker)); }
  catch (error) { controller.abort(error); throw error; }
  finally { signal?.removeEventListener("abort", abort); }
  for (const { block, values } of blocks) {
    block.values = values;
    delete block.chunks;
  }
  delete (document as { pieces?: unknown }).pieces;
}

/** Page `page` of a column `block` holds, as it was sent: `rows` rows a page, in byte planes where the column says so. */
export function pageOf(block: Block, page: number, rows: number): ArrayBuffer {
  const values = block.values!, perRow = values.length / Math.max(block.shape[0], 1), width = values.BYTES_PER_ELEMENT;
  const part = values.slice(page * rows * perRow, (page + 1) * rows * perRow);
  const bytes = new Uint8Array(part.buffer, part.byteOffset, part.byteLength);
  if (!block.planes || width === 1) return bytes.buffer as ArrayBuffer;
  const planes = new Uint8Array(bytes.length);
  for (let plane = 0, to = 0; plane < width; plane += 1) for (let from = plane; from < bytes.length; from += width) planes[to++] = bytes[from];
  return planes.buffer;
}

/** One page's `count` values written at `at`, out of byte planes where it was sent in them. */
function place({ block, values }: Fetched, at: number, count: number, bytes: Uint8Array): void {
  const width = ARRAYS[block.dtype].BYTES_PER_ELEMENT;
  if (bytes.byteLength !== count * width)
    throw new Error(`cavitas: Source scene/${block.piece}: a page of column ${block.piece} holds ${bytes.byteLength} bytes, expected ${count * width}; use the Source matching this scene or export it again.`);
  let laid = bytes;
  if (block.planes && width > 1) {
    laid = new Uint8Array(bytes.byteLength);
    for (let plane = 0; plane < width; plane += 1)
      for (let value = 0, from = plane * count, to = plane; value < count; value += 1, from += 1, to += width) laid[to] = bytes[from];
  }
  values.set(new ARRAYS[block.dtype](laid.buffer as ArrayBuffer, laid.byteOffset, count), at);
}
