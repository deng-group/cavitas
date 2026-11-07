/**
 * The pieces of a fetched sequence that have arrived, and the frames composed from them (`stream.ts` decides what
 * is held; this holds it). It touches no page: the composer runs it on the page's own thread for a small run and in
 * a worker for a large one (`stream-composer.ts`), so the same code composes a frame wherever it is composed.
 */
import { boxesOf, composeFrame, composeFrameBoxes, packChunk, readChunk, type Chunk, type MemberTiles, type Sample } from "./stream-pieces";
import { placePacked } from "../viewer/gl/packed-positions";
import { composeWhole, placeWhole, readBoxes, readWhole, wholeBoxes, type BlockBoxes, type WholeFrame } from "./stream-whole-frames";

/** What a hold needs to know of the run, sent once. */
export interface HoldShape {
  /** The first frame, `sites × 3`. */
  reference: Float32Array;
  tileOf: Int32Array;
  groupSites: Int32Array;
  groupStarts: Int32Array;
  tiles: number;
  /** Frames a chunk spans, frames a pyramid block holds, the coarsest pyramid level. */
  span: number;
  block: number;
  levels: number;
  /** A pyramid displacement is this many units to the angstrom. */
  shiftScale: number;
}

export interface Shifts {
  samples: number;
  /** `samples × tiles × 3`, in the stream's units. */
  shifts: Int32Array;
}

export interface PieceHold {
  /**
   * Keep a chunk, a frame alone or a pyramid block, as `path` names it, from the bytes the kernel sent; `summed`,
   * a chunk the store reader read and summed already (`stream-reader.worker.ts`).
   */
  receive(path: string, bytes: ArrayBuffer, summed?: boolean): void;
  /** Give up the piece `path` names. */
  drop(path: string): void;
  /** Frame `frame` as exact as what is held, into `out`, `stride` floats a site with xyz first. */
  compose(frame: number, out: Float32Array, stride: number): void;
  /** The same frame's tile boxes, `tiles × 6`. */
  boxes(frame: number): Float32Array;
  /**
   * Where every group of `frame` is held: the frame packed as the chunks hold it into `packed` and `meta`
   * (`viewer/gl/packed-positions.ts` `placePacked`), its floats left for whoever wants them. False, nothing
   * written, where a group is not held.
   */
  composePacked(frame: number, packed: Uint16Array, meta: Float32Array): boolean;
  /** A chunk or a frame alone held, as the bytes the kernel sent; null if it is not held. */
  pack(path: string): ArrayBuffer | null;
  clear(): void;
}

/** A hold of `shape`'s pieces; `inPlace`, it keeps each piece in the very bytes it is handed (`readChunk`). */
export function pieceHold(shape: HoldShape, inPlace = false): PieceHold {
  const { reference, tileOf, groupSites, groupStarts, span, block, levels, shiftScale } = shape;
  const groups = groupStarts.length - 1;
  const chunks = new Map<string, Chunk>();
  const lone = new Map<string, Chunk>();
  const pyramid = new Map<string, Shifts>();
  const memberTiles: MemberTiles = new Map();
  /** Frames sent whole (`stream-whole-frames.ts`), each with the bytes it arrived in, and each block's boxes. */
  const wholes = new Map<number, { whole: WholeFrame; bytes: ArrayBuffer }>();
  const blockBoxes = new Map<number, BlockBoxes>();
  /** A frame held whole with its block's boxes. */
  const wholeOf = (frame: number) => {
    const held = wholes.get(frame);
    const boxes = held && blockBoxes.get(held.whole.block);
    return held && boxes ? { whole: held.whole, boxes } : null;
  };
  const referenceBoxes = boxesOf(reference, tileOf, shape.tiles);

  function sampleFor(frame: number): Sample | null {
    for (let level = 0; level <= levels; level += 1) {
      const sample = Math.round(frame / 2 ** level);
      const blockIndex = Math.floor(sample / block);
      const found = pyramid.get(`${level}/${blockIndex}`);
      if (found && sample - blockIndex * block < found.samples) {
        return { shifts: found.shifts, offset: (sample - blockIndex * block) * shape.tiles * 3, scale: 1 / shiftScale };
      }
    }
    return null;
  }

  function heldFor(frame: number): ([Chunk, number] | undefined)[] {
    const index = Math.floor(frame / span);
    const held: ([Chunk, number] | undefined)[] = new Array(groups);
    for (let group = 0; group < groups; group += 1) {
      const chunk = chunks.get(`${index}/${group}`);
      const single = lone.get(`${frame}/${group}`);
      held[group] = chunk && frame - index * span < chunk.frames ? [chunk, frame - index * span] : single ? [single, 0] : undefined;
    }
    return held;
  }

  return {
    receive(path, bytes, summed = false) {
      const kind = path.split("/")[0];
      if (kind === "boxes") {
        const boxes = readBoxes(bytes);
        blockBoxes.set(boxes.block, boxes);
      } else if (kind === "whole") {
        const whole = readWhole(bytes);
        wholes.set(whole.frame, { whole, bytes });
      } else if (kind === "chunk" || kind === "frame") {
        const { index, group, chunk } = readChunk(bytes, tileOf, groupSites, groupStarts, inPlace, memberTiles, summed);
        (kind === "frame" ? lone : chunks).set(`${index}/${group}`, chunk);
      } else if (kind === "shifts") {
        const view = new DataView(bytes);
        const samples = view.getUint32(12, true);
        const tiles = view.getUint32(16, true);
        pyramid.set(`${view.getUint32(4, true)}/${view.getUint32(8, true)}`, { samples, shifts: new Int32Array(bytes, 20, samples * tiles * 3) });
      }
    },
    drop(path) {
      const [kind, first, second] = path.split("/");
      const key = `${first}/${second}`;
      if (kind === "chunk") chunks.delete(key);
      else if (kind === "frame") lone.delete(key);
      else if (kind === "shifts") pyramid.delete(key);
      else if (kind === "whole") wholes.delete(Number(first));
      else if (kind === "boxes") blockBoxes.delete(Number(first));
    },
    compose(frame, out, stride) {
      const held = wholeOf(frame);
      if (held) return composeWhole(held.whole, held.boxes, tileOf, groupSites, out, stride);
      composeFrame(reference, tileOf, sampleFor(frame), heldFor(frame), groupSites, groupStarts, out, stride);
    },
    boxes: (frame) => {
      const held = wholeOf(frame);
      return held ? wholeBoxes(held.boxes) : composeFrameBoxes(referenceBoxes, sampleFor(frame), heldFor(frame));
    },
    composePacked(frame, packed, meta) {
      const whole = wholeOf(frame);
      if (whole) return placeWhole(whole.whole, whole.boxes, packed, meta), true;
      const held = heldFor(frame);
      if (!held.length || held.some((piece) => !piece)) return false;
      held.forEach((piece, group) => placePacked(piece![0], piece![1], packed, meta, groupStarts[group]));
      return true;
    },
    pack(path) {
      const [kind, first, second] = path.split("/");
      if (kind === "whole") return wholes.get(Number(first))?.bytes.slice(0) ?? null;
      const chunk = (kind === "chunk" ? chunks : kind === "frame" ? lone : null)?.get(`${first}/${second}`);
      return chunk ? packChunk(chunk, Number(first), Number(second)) : null;
    },
    clear() {
      memberTiles.clear();
      chunks.clear();
      lone.clear();
      pyramid.clear();
      wholes.clear();
      blockBoxes.clear();
    },
  };
}
