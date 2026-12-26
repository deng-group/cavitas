import { placeChunk, readChunk, type Chunk } from "./stream-pieces";

/**
 * Exact frames of a fetched run for a reader that is not the picture (`feature/run.ts`): the playhead is not moved,
 * nothing held for playback is given up, and no piece is asked for while the picture waits for one of its own.
 *
 * A frame asked for alone is read frame by frame, group by group. One that follows the frame read before it is read
 * from its chunk, which is kept until a frame outside it is asked for, so a walk through a run asks for each piece once.
 * Frames are read one after another, in the order they are asked for.
 */
export interface FrameReadSource {
  sites: number;
  groups: number;
  span: number;
  tileOf: Int32Array;
  groupSites: Int32Array;
  groupStarts: Int32Array;
  /** Whether a piece can be read from this device rather than the network. */
  kept(path: string): boolean;
  stored(path: string, signal: AbortSignal): Promise<ArrayBuffer | null>;
  network(path: string, signal: AbortSignal): Promise<ArrayBuffer | null>;
  /** Resolves once the picture waits for nothing. */
  idle(): Promise<void>;
}

/** Pieces read at once. */
const READS = 4;

export type FrameRead = (frame: number, signal: AbortSignal) => Promise<Float32Array>;

/** `read` asked one frame at a time. */
export function inTurn(read: FrameRead): FrameRead {
  let last: Promise<unknown> = Promise.resolve();
  return (frame, signal) => {
    const mine = last.catch(() => {}).then(() => { signal.throwIfAborted(); return read(frame, signal); });
    last = mine;
    return mine;
  };
}

export function frameReader(source: FrameReadSource): FrameRead {
  const { groups, span, tileOf, groupSites, groupStarts } = source;
  let before = -2;
  let held: { index: number; chunks: Chunk[] } | null = null;
  return inTurn(async (frame, signal) => {
    const index = Math.floor(frame / span);
    const walking = frame === before + 1 || Math.floor(before / span) === index;
    before = frame;
    const out = new Float32Array(source.sites * 3);
    if (held?.index !== index) {
      const chunks = new Array<Chunk>(groups);
      let next = 0;
      const read = async (): Promise<void> => {
        while (next < groups) {
          const group = next++;
          const chunk = `chunk/${index}/${group}`, kept = source.kept(chunk), whole = walking || kept;
          await source.idle();
          signal.throwIfAborted();
          const bytes = await (kept ? source.stored : source.network)(whole ? chunk : `frame/${frame}/${group}`, signal);
          signal.throwIfAborted();
          if (!bytes) throw new Error(`cavitas: frame ${frame} did not arrive`);
          const piece = readChunk(bytes, tileOf, groupSites, groupStarts).chunk;
          if (walking) chunks[group] = piece;
          else placeChunk(piece, whole ? frame - index * span : 0, out, groupSites, groupStarts[group]);
        }
      };
      await Promise.all(Array.from({ length: Math.min(READS, groups) }, read));
      if (!walking) return out;
      held = { index, chunks };
    }
    held.chunks.forEach((chunk, group) => placeChunk(chunk, frame - index * span, out, groupSites, groupStarts[group]));
    return out;
  });
}

/** `idle` for a stream whose picture is `busy` until it says otherwise through the returned `rest`. */
export function restfulness(busy: () => boolean): { idle(): Promise<void>; rest(): void } {
  let waiting: (() => void)[] = [];
  return {
    idle: () => (busy() ? new Promise((done) => waiting.push(done)) : Promise.resolve()),
    rest: () => {
      if (!waiting.length || busy()) return;
      const woken = waiting;
      waiting = [];
      for (const wake of woken) wake();
    },
  };
}
