/**
 * A frame sent whole past the points path's threshold (`cavitas/studio/stream_whole.py`): `CVW2`, every site's three
 * 16-bit integers in the groups' order, and `CVB1`, each tile's origin and span over the block of frames the integers
 * are 65535ths of. Together they are the packing the card decodes (`viewer/gl/packed-positions.ts`) byte for byte.
 * Nothing here touches a page: the composer's worker places a frame with it.
 */
import { PACKED_VALUES, STEPS, TILE_FLOATS } from "../viewer/gl/packed-positions";

export interface WholeFrame {
  frame: number;
  block: number;
  /** `sites × 3`, in the groups' order. */
  integers: Uint16Array;
}

export interface BlockBoxes {
  block: number;
  /** `tiles × 8`: each tile's origin xyz, 0, span xyz, 0 over the block. */
  meta: Float32Array;
}

const HEADER = 16;

const magicOf = (bytes: ArrayBuffer): string => (bytes.byteLength >= HEADER ? String.fromCharCode(...new Uint8Array(bytes, 0, 4)) : "");

export function readWhole(bytes: ArrayBuffer): WholeFrame {
  if (magicOf(bytes) !== "CVW2") throw new Error("cavitas: a whole frame is not CVW2");
  const view = new DataView(bytes);
  return { frame: view.getUint32(4, true), block: view.getUint32(12, true), integers: new Uint16Array(bytes, HEADER, view.getUint32(8, true) * PACKED_VALUES) };
}

export function readBoxes(bytes: ArrayBuffer): BlockBoxes {
  if (magicOf(bytes) !== "CVB1") throw new Error("cavitas: a block's boxes are not CVB1");
  const view = new DataView(bytes);
  return { block: view.getUint32(4, true), meta: new Float32Array(bytes, HEADER, view.getUint32(8, true) * TILE_FLOATS) };
}

/** The frame into a buffer's packing (`packingOf`), which holds no floats: whoever wants them decodes them. */
export function placeWhole(whole: WholeFrame, boxes: BlockBoxes, packed: Uint16Array, meta: Float32Array): void {
  packed.set(whole.integers);
  meta.set(boxes.meta);
}

/** Each tile's box over the block, `tiles × 6`, least then greatest xyz. */
export function wholeBoxes(boxes: BlockBoxes): Float32Array {
  const tiles = boxes.meta.length / TILE_FLOATS;
  const out = new Float32Array(tiles * 6);
  for (let tile = 0; tile < tiles; tile += 1) {
    for (let axis = 0; axis < 3; axis += 1) {
      const origin = boxes.meta[tile * TILE_FLOATS + axis];
      out[tile * 6 + axis] = origin;
      out[tile * 6 + 3 + axis] = origin + boxes.meta[tile * TILE_FLOATS + 4 + axis];
    }
  }
  return out;
}

/** The frame's xyz into `out`, `stride` floats a site in site order, decoded as the card decodes it. */
export function composeWhole(whole: WholeFrame, boxes: BlockBoxes, tileOf: Int32Array, groupSites: Int32Array, out: Float32Array, stride: number): void {
  const { integers } = whole;
  const { meta } = boxes;
  for (let at = 0; at < groupSites.length; at += 1) {
    const site = groupSites[at];
    const tile = tileOf[site] * TILE_FLOATS;
    for (let axis = 0; axis < 3; axis += 1) {
      out[site * stride + axis] = meta[tile + axis] + (integers[at * PACKED_VALUES + axis] / STEPS) * meta[tile + 4 + axis];
    }
  }
}
