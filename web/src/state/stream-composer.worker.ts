/**
 * The composer of a large fetched sequence, off the page's thread (`stream-composer.ts` starts it): it holds the
 * pieces the page hands it and composes a frame, packed at 6 bytes a site and 32 a tile
 * (`viewer/gl/packed-positions.ts`), into a buffer the page lends it, which goes back to the page and to the card
 * as it is. No float of a played frame is written here or on the page unless a reader wants it.
 */
import { pieceHold, type HoldShape, type PieceHold } from "./stream-hold";
import { pieceReads } from "./stream-reads";
import type { ComposerReply, ComposerRequest } from "./stream-composer";
import { pack, packedBytes, packingOf } from "../viewer/gl/packed-positions";

let hold: PieceHold | null = null;
let texels = 0;
let shape: HoldShape | null = null;
/** Every frame composed as floats and packed from them, as before 2026-10-23: `__CAVITAS_PACK_FROM_FLOATS__`, to measure. */
let fromFloats = false;
/** The floats a frame not held whole is composed into before it is packed: made once, at its first such frame. */
let floats: Float32Array | null = null;
const floatsHere = () => {
  if (!floats || floats.length !== texels * 4) {
    floats = new Float32Array(texels * 4);
    for (let texel = 0; texel < texels; texel += 1) floats[texel * 4 + 3] = 1;
  }
  return floats;
};
/** Pieces this worker is fetching itself, by the page's id, so the page can cancel one; read into kept buffers. */
const fetching = new Map<number, AbortController>();
const reads = pieceReads();

/** Fetch a piece into the hold, telling the page its length and its header; the page's thread never holds its bytes. */
function fetchPiece(id: number, path: string, url: string): void {
  const controller = new AbortController();
  fetching.set(id, controller);
  const failed = () => reply({ kind: "fetched", id, bytes: 0, head: null });
  fetch(url, { signal: controller.signal })
    .then((response) => (response.ok ? reads.read(response, path) : null))
    .then((bytes) => {
      if (!fetching.delete(id)) return;
      if (!bytes) return failed();
      hold?.receive(path, bytes);
      reply({ kind: "fetched", id, bytes: bytes.byteLength, head: bytes.slice(0, 16) });
    })
    .catch(() => fetching.delete(id) && failed());
}

const reply = (message: ComposerReply, transfer: Transferable[] = []) =>
  (self as unknown as { postMessage(message: unknown, transfer: Transferable[]): void }).postMessage(message, transfer);

self.onmessage = (event: MessageEvent<ComposerRequest>) => {
  const message = event.data;
  if (message.kind === "start") {
    shape = message.shape as HoldShape;
    hold = pieceHold(shape, true);
    texels = message.texels;
    fromFloats = message.fromFloats;
  } else if (message.kind === "piece") hold?.receive(message.path, message.bytes);
  else if (message.kind === "drop") {
    hold?.drop(message.path);
    reads.release(message.path);
  }
  else if (message.kind === "compose") {
    const tiles = shape?.tiles ?? 0;
    const asked = performance.now();
    let buffer = message.into;
    const fresh = !buffer || buffer.byteLength < packedBytes(texels, tiles);
    if (fresh) buffer = new ArrayBuffer(packedBytes(texels, tiles));
    const began = performance.now();
    // A frame every group of which is held is packed as its chunks hold it, with no float written; another (a
    // preview) is composed as floats into the worker's own array, then packed from them.
    const packing = packingOf(buffer!, texels, tiles)!;
    const fused = !fromFloats && Boolean(hold?.composePacked(message.frame, packing.texels, packing.tiles));
    // A run read whole hands the worker no first frame (`stream-whole.ts`): a frame not held whole is not composed.
    const data = fused || !shape?.reference.length ? null : floatsHere();
    if (data) hold?.compose(message.frame, data, 4);
    const placedAt = performance.now();
    const boxed = hold?.boxes(message.frame) ?? new Float32Array(0);
    const composedAt = performance.now();
    if (shape && data) pack(data, { tileOf: shape.tileOf, groupSites: shape.groupSites, tiles }, packing, boxed);
    const composeMs = composedAt - began;
    const packMs = performance.now() - composedAt;
    const boxes = boxed.buffer as ArrayBuffer;
    const texelled = buffer!;
    reply({ kind: "composed", frame: message.frame, version: message.version, data: texelled, boxes, composeMs, packMs,
      stages: { freshMs: began - asked, placeMs: placedAt - began, boxesMs: composedAt - placedAt, packMs, fresh, fused, sentAt: performance.now() + performance.timeOrigin } },
      [texelled, boxes]);
  } else if (message.kind === "fetch") fetchPiece(message.id, message.path, message.url);
  else if (message.kind === "abort") {
    fetching.get(message.id)?.abort();
    fetching.delete(message.id);
  } else if (message.kind === "pack") {
    const bytes = hold?.pack(message.path) ?? null;
    reply({ kind: "packed", id: message.id, bytes }, bytes ? [bytes] : []);
  } else if (message.kind === "stop") {
    hold?.clear();
    hold = null;
    floats = null;
    for (const controller of fetching.values()) controller.abort();
    fetching.clear();
    self.close();
  }
};
