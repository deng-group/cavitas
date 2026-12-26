/**
 * What a streamed sequence is to the rest of the page (`stream.ts` builds one).
 *
 * `StreamDocument` is what the scene carries for it, written by
 * `cavitas/studio/streams.py`'s `FrameStream.document`: where to ask, and how
 * the sites are cut into tiles and groups. `FrameStream` is what playback and
 * the detail plan read from it: frames as exact as what has arrived, which of
 * them are exact, and what it holds.
 */

import type { StreamRun } from "./frame-store";
import type { FillReport } from "./stream-fill";
import type { FrameData } from "../viewer/gl/packed-positions";
import type { DownloadAll } from "./stream-download";

export interface StreamDocument {
  token: string;
  /** Where to ask, in order: relative to the page first, then the kernel's own server. */
  urls: string[];
  /** Frames a pyramid block, a gaps block and the box a chunk is quantized in span. */
  block: number;
  /** Frames a chunk spans: `block`, or a power of two less for a large run; absent on pages written before it. */
  chunk?: number;
  /** The coarsest pyramid level: one block of samples `2^levels` frames apart. */
  levels: number;
  tiles: number;
  /** Base64 `Int32Array`s: each site's tile, the groups' sites, their starts, each tile's group. */
  tileOf: string;
  groupSites: string;
  groupStarts: string;
  groupOfTile: string;
  /** A pyramid displacement is this many units to the angstrom. */
  shiftScale: number;
  /** A step whose framework moved further than this is a cut, as an embedded run's is. */
  matchTolerance: number;
  /** The run's `RunId` and layout, which the pieces the page keeps are filed under (`frame-store.ts`); absent for a run with none. */
  run?: StreamRun;
  /** Whether the kernel serves every frame whole (`cavitas/studio/stream_whole.py`), past the points path's threshold. */
  whole?: boolean;
}

export interface FrameStream {
  readonly count: number;
  readonly sites: number;
  /** Each site's tile, which the detail plan's bricks are. */
  readonly tileOf: Int32Array;
  /** The sites in the groups' order, each group's members together, as its chunks keep them. */
  readonly groupSites: Int32Array;
  readonly tiles: number;
  /** Frames one chunk spans: what becomes exact together. */
  readonly span: number;
  /**
   * One frame, `sites × 3`, as exact as what has arrived, for a reader on the CPU. Valid until the next call.
   * Where frames are composed off the page's thread it is a frame a buffer on the page holds, or, where none
   * does, the pyramid's preview of it.
   */
  frame(index: number): Float32Array;
  /** One frame exact, `sites × 3`, the caller's own: the playhead and what is held for it are left as they are. */
  read(index: number, signal: AbortSignal): Promise<Float32Array>;
  /** Whether frames are composed off the page's thread, so `take` may have to be asked again once `onComposed` says so. */
  readonly offThread: boolean;
  /**
   * Ask for the frames a picture will read, most urgent first; the few just past them in the direction `way` are
   * asked for after them, so playing on finds its next frame composed.
   */
  prepare(frames: readonly number[], way: number): void;
  /** Whether `take(index)` would give the frame now, or a texture already holds it as it stands. */
  ready(index: number): boolean;
  /**
   * The frame as it stands now, as a position texture takes it: four floats a texel (xyz and 1), or, composed off
   * the page's thread, its packed buffer (`FrameData`), with its tile
   * boxes, `tiles × 6`, which the detail plan's bricks are measured from. The caller's until it hands the buffer
   * back with `recycle`. Null while it is composed: ask with `prepare`, and hear it with `onComposed`.
   */
  take(index: number): { data: FrameData; boxes: Float32Array } | null;
  /** A buffer `take` gave that a texture let go: lent to the composer again, or, with `reuse` false, forgotten. */
  recycle(data: FrameData, reuse?: boolean): void;
  /** Hear that a frame asked for off the page's thread was composed. Returns the way to stop. */
  onComposed(listener: () => void): () => void;
  /** Changes whenever what `frame(index)` would return changes. */
  version(index: number): number;
  /** Whether every group the picture draws has arrived for this frame, so `frame(index)` is exact, not composed. */
  exact(index: number): boolean;
  /** Whether every group the picture draws that has not arrived for this frame is kept in the browser's store. */
  stored(index: number): boolean;
  /** The playhead and which way it is going, so what it needs next is asked for. */
  aim(index: number, direction: number): void;
  /** Whether the playhead loops, so the first frames are asked for, and kept, ahead of the last. */
  loop(on: boolean): void;
  /** Loop now if the browser's store keeps every chunk of the run, once the page has read what it keeps. */
  loopIfKept(): void;
  /** Which tiles the picture draws in detail now, by level; null for every tile. */
  want(levels: Uint8Array | null): void;
  /**
   * The steps into each frame that are cuts, among the blocks heard about so
   * far, and how many blocks those are; `gaps.heard` changes when it does.
   */
  readonly gaps: { readonly cuts: readonly number[]; readonly heard: number };
  /** The frames exact now, as `[first, last]` runs in order: the same array until that set changes. */
  readonly buffered: readonly (readonly [number, number])[];
  /** Bytes of every piece that has arrived, as the page received them. */
  readonly received: number;
  /** Bytes a second that arrived from the kernel over the last few seconds, for the picture and the fill. */
  downloadRate(): number;
  /** Of what `frames` need for the groups drawn in detail, the share that has arrived, counted by sites. */
  arrivedShare(frames: readonly number[]): number;
  /** Groups the sites are cut into, and how many of them the picture draws in detail now. */
  readonly groups: number;
  readonly detailGroups: number;
  /** The background fill of every piece into the browser's store (`stream-fill.ts`). */
  readonly fill: FillReport;
  /** Cache the current viewpoint first, then the remaining run; both stages count committed pieces. */
  downloadAll?: DownloadAll;
  /** Pieces asked for and not yet arrived, and pieces the plan has yet to ask for. */
  readonly requests: { inFlight: number; queued: number };
  /** Hear that something arrived, or that which frames are exact changed. Returns the way to stop. */
  onArrival(listener: () => void): () => void;
  /** Bytes of pieces and composed frames held, for the check that they stay bounded. */
  readonly held: number;
  /** What `held` may reach now. */
  readonly budget: number;
  dispose(): void;
}
