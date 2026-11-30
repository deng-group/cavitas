/**
 * Pieces the composer's worker fetches itself (`stream-composer.worker.ts`), each read into a buffer of its own kept
 * for the next of the same length once the hold gives the piece up, rather than a new `ArrayBuffer` a response.
 *
 * At 10.1 M sites a whole frame is 60.7 MB, and each one was a fresh buffer the worker's collector reached in its
 * own time. Read into a kept buffer through the body's own reader (`mode: "byob"`), a frame
 * costs no allocation once the first few have arrived.
 */

/**
 * `bytes` inflated where they are still in gzip's own wrapping; as they are otherwise. A server that says a piece is
 * gzipped (`Content-Encoding`) has it inflated by the browser's network process before any reader sees it.
 */
export async function inflated(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

export interface PieceReads {
  /** The piece's bytes, read into a kept buffer where its length is known and the body allows it; null if cut short. */
  read(response: Response, path: string): Promise<ArrayBuffer | null>;
  /** The piece at `path` is given up: its buffer may be read into again. */
  release(path: string): void;
}

export function pieceReads(kept = 4): PieceReads {
  const free: ArrayBuffer[] = [];
  const owned = new Map<string, ArrayBuffer>();
  const take = (size: number): ArrayBuffer => {
    const at = free.findIndex((buffer) => buffer.byteLength === size);
    return at >= 0 ? free.splice(at, 1)[0] : new ArrayBuffer(size);
  };
  return {
    async read(response, path) {
      const size = Number(response.headers.get("Content-Length"));
      if (!(size > 0) || !response.body) return response.arrayBuffer();
      let reader: ReadableStreamBYOBReader;
      try {
        reader = response.body.getReader({ mode: "byob" });
      } catch {
        return response.arrayBuffer();
      }
      let buffer = take(size);
      let at = 0;
      while (at < size) {
        const { value, done } = await reader.read(new Uint8Array(buffer, at, size - at));
        if (value) (buffer = value.buffer as ArrayBuffer), (at += value.byteLength);
        if (done) break;
      }
      if (at !== size) return null;
      owned.set(path, buffer);
      return buffer;
    },
    release(path) {
      const buffer = owned.get(path);
      owned.delete(path);
      if (buffer && free.length < kept) free.push(buffer);
    },
  };
}
