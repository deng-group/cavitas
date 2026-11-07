import { DEFAULT_MODE } from "./playback-mode";

import { onDispose, type Runtime } from "./runtime";
import type { FramesDocument, RigidMoveDocument, StepDocument } from "../types";

import { frameStreamFor } from "./stream-whole";
import { fromBase64 } from "../document/codec";
import type { FrameStream } from "./stream-types";

/**
 * One structure's frames, and where the playhead is in them.
 *
 * It is a store of its own rather than a few more settings, for the reason the
 * camera is: a playing sequence writes an index thirty to sixty times a second,
 * and the whole panel subscribes to the settings store. A frame index in there
 * would re-render every control in the panel on every frame of playback.
 *
 * The coordinates themselves are not in the store at all. They never change,
 * they are megabytes, and nothing re-renders when they arrive — so they are
 * decoded once at module scope, next to the document they came in.
 */

/** One sequence, decoded out of the page into arrays the driver can index. */
export interface Frames {
  count: number;
  sites: number;
  /** `count × sites × 3`, in the same frame as `sites[].cartesian`. */
  positions: Float32Array;
  /** `count × sites`, or null when every frame holds every site. */
  present: Uint8Array | null;
  labels: string[];
  /** One formula per frame, where a split page's list names them; see `FramesDocument.formulas`. */
  formulas: string[];
  movingFramework: boolean;
  /** One verdict per gap. Empty for a scene written before steps existed. */
  steps: StepDocument[];
  rigidMoves: RigidMoveDocument[][];
  rigidUnits: number[][];
  /**
   * One frame's coordinates, `sites × 3`: a view into `positions` for frames
   * the page carries, or the stream's best picture of it for frames it fetches.
   * Everything that draws or measures a frame reads it through this.
   * A fetched view may be reused by the next read: consume it before requesting another frame.
   */
  frame(index: number): Float32Array;
  /** The frames' source when they are fetched rather than carried. */
  stream: FrameStream | null;
}

/**
 * The packed block, as bytes.
 *
 * **This costs more than it looks like it costs, and the number is worth
 * knowing before anybody enlarges a sequence.** Three things are live at once
 * while it runs: `base64`, which the DOM owns and which is `4N/3`; the
 * byte-per-character string `atob` returns, which is `N`; and the array being
 * filled, which is another `N`. Peak is therefore **3.33 N** — ten thousand
 * atoms across six hundred frames is 72 MB packed and about 240 MB live, and in
 * a notebook the parent document holds the encoded copy too, which takes it to
 * around 336 MB.
 *
 * Decoding straight out of the base64 without the intermediate string would
 * take that to 2.33 N for a change inside this one function, and storing a site
 * that never moves once rather than once per frame would take ten to thirty
 * times more off the payload itself. Neither is done: they are transport rather
 * than renderer, and the renderer was the thing being replaced. The
 * `Float32Array` built below is a view on this buffer and costs nothing extra,
 * which is correct and should stay that way.
 */
export function decode(base64: string): Uint8Array {
  return fromBase64(base64);
}

/** What a sequence of frames is made of, held as plain arrays. */
export interface SequenceData {
  count: number;
  sites: number;
  positions: Float32Array;
  present: Uint8Array | null;
  steps: StepDocument[];
  rigidMoves: RigidMoveDocument[][];
  rigidUnits: number[][];
  movingFramework: boolean;
}

/** A sequence made from plain arrays. */
export function framesOf(data: SequenceData): Frames {
  const stride = data.sites * 3;
  return {
    ...data,
    labels: [],
    formulas: [],
    frame: (index) => {
      const frame = Math.max(0, Math.min(data.count - 1, Math.trunc(index)));
      return data.positions.subarray(frame * stride, (frame + 1) * stride);
    },
    stream: null,
  };
}

export function bytesOf(positions: FramesDocument["positions"]): Uint8Array {
  return typeof positions === "string" ? decode(positions) : new Uint8Array(positions.buffer, positions.byteOffset, positions.byteLength);
}

export function read(block: FramesDocument | undefined, runtime: Runtime): Frames | null {
  if (!block || block.count < 1) return null;
  if (block.stream) return streamed(block, runtime);
  const bytes = bytesOf(block.positions);
  const expected = block.count * block.sites * 3 * 4;
  if (bytes.byteLength !== expected) {
    // A truncated block would draw a structure collapsed onto the origin, which
    // looks like a chemistry problem and is not one. Better no playback.
    console.error(`cavitas: frames are ${bytes.byteLength} bytes, expected ${expected}`);
    return null;
  }
  const positions = new Float32Array(bytes.buffer, bytes.byteOffset, block.count * block.sites * 3);
  const stride = block.sites * 3;
  return {
    count: block.count,
    sites: block.sites,
    positions,
    present: block.present ? decode(block.present) : null,
    labels: block.labels ?? [],
    formulas: block.formulas ?? [],
    movingFramework: Boolean(block.movingFramework),
    steps: block.steps ?? [],
    rigidMoves: block.rigidMoves ?? [],
    rigidUnits: block.rigidUnits ?? [],
    frame: (index) => {
      const frame = Math.max(0, Math.min(block.count - 1, Math.trunc(index)));
      return positions.subarray(frame * stride, (frame + 1) * stride);
    },
    stream: null,
  };
}

/**
 * A sequence whose frames are fetched: the first frame from the page, the rest
 * from the stream. It has no verdicts, turns and presence mask of its own —
 * nothing was measured before it was served — so it plays on the atoms' curve.
 */
export function streamed(block: FramesDocument, runtime: Runtime): Frames | null {
  const bytes = bytesOf(block.positions);
  if (bytes.byteLength !== block.sites * 3 * 4) {
    console.error(`cavitas: a streamed sequence's first frame is ${bytes.byteLength} bytes, expected ${block.sites * 12}`);
    return null;
  }
  const reference = new Float32Array(bytes.buffer, bytes.byteOffset, block.sites * 3);
  const stream = frameStreamFor(block.stream!, block.count, block.sites, reference, runtime);
  onDispose(runtime, () => stream.dispose());
  // A loop the browser's store keeps whole is read from the disk as the page opens, before the first pass needs it.
  if ((block.mode ?? DEFAULT_MODE) === "loop") stream.loopIfKept();
  let labels: string[] | null = block.labels?.length ? block.labels : null;
  return {
    count: block.count,
    sites: block.sites,
    positions: reference,
    present: null,
    // The frame numbers, made when first asked for rather than shipped.
    get labels() {
      labels ??= Array.from({ length: block.count }, (_, index) => String(index));
      return labels;
    },
    formulas: [],
    movingFramework: true,
    steps: [],
    rigidMoves: [],
    rigidUnits: [],
    frame: (index) => stream.frame(index),
    stream,
  };
}
