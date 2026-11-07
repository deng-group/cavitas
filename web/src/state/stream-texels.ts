/**
 * The composed frames of a fetched sequence that live on the page: the window around the playhead, as the texel
 * buffers the position textures upload (`stream.ts` keeps one).
 *
 * A buffer is lent to the composer, comes back holding a frame, waits here until the driver binds it, and is the
 * texture's from then on; when the texture takes another frame, the one it let go is lent to the composer again.
 * So a frame of a million sites is composed into a buffer that already exists and uploaded from it as it is, and
 * nothing on the page's thread walks its sites.
 */
import type { Composer } from "./stream-composer";
import type { PieceHold } from "./stream-hold";
import { recordMainLoop } from "../lib/probe";
import { decodeXyz, packedBytes, packingOf, type FrameData, type Layout } from "../viewer/gl/packed-positions";

export interface Texels {
  /** Four floats a texel, xyz and 1, where the page composes; a packed frame's buffer where a worker does. */
  data: FrameData;
  /** Each tile's box at the frame, `tiles × 6`. */
  boxes: Float32Array;
}

/**
 * Composed frames kept off the card, ready, on their way or free, in bytes; never fewer than three frames, never more
 * than eight. Four of M2's packed frames (7.7 MB each), three of its frames as floats (17.7 MB).
 */
const SPARE_BYTES = 32 * 1024 * 1024;
/** Frames asked of a composer off the page's thread at once: one being composed while the next is asked. */
const ASKED = 2;

export interface TexelWindow {
  /** Ask for these frames, most urgent first; frames composed and not among them are the first given up. */
  prepare(frames: readonly number[]): void;
  /** Whether `take(frame)` would give the frame now, or a texture already holds it as it stands. */
  ready(frame: number): boolean;
  /** The frame as it stands now, the caller's until `recycle`; null while it is composed. */
  take(frame: number): Texels | null;
  /** A buffer a texture let go: lent to the composer again, or, with `reuse` false, forgotten. */
  recycle(data: FrameData, reuse?: boolean): void;
  /** The frame's xyz, `sites × 3`, from the buffer on the page holding it as it stands, or as it stood last; null if none does. */
  frame(frame: number): Float32Array | null;
  /** Hand back a frame the composer finished; called within `prepare` by a composer on the page's thread. */
  composed(frame: number, version: number, data: FrameData, boxes: Float32Array): void;
  /** Hear that a frame was composed. */
  onComposed(listener: () => void): () => void;
  /** Bytes of the buffers kept off the card. */
  readonly bytes: number;
  clear(): void;
}

/**
 * `packed`: where a composer off the page's thread packs each frame (`packed-positions.ts`), the run's tiles and
 * how many there are, so a reader's xyz is decoded from a frame's integers when it wants them, and a buffer is
 * counted at what it holds, 6 bytes a site and 32 a tile; null where a buffer holds the floats alone, 16 bytes a
 * site.
 */
export function texelWindow(
  composer: () => Composer,
  version: (frame: number) => number,
  texels: number,
  sites: number,
  packed: Layout | null = null,
): TexelWindow {
  const frameBytes = packed === null ? texels * 16 : packedBytes(texels, packed.tiles);
  const ready = new Map<number, { version: number; data: FrameData; boxes: Float32Array }>();
  const asked = new Map<number, number>();
  const lent = new Map<FrameData, { frame: number; version: number }>();
  const pool: FrameData[] = [];
  /** Whether a buffer is one this window lends: a packed frame's size, or floats for every texel. */
  const fits = (data: FrameData) => (data instanceof ArrayBuffer ? data.byteLength === frameBytes : data.length === texels * 4);
  const listeners = new Set<() => void>();
  const limit = Math.max(3, Math.min(8, Math.floor(SPARE_BYTES / frameBytes)));
  let wanted: readonly number[] = [];
  let xyz: { frame: number; version: number; data: Float32Array } | null = null;
  let cleared = false;

  const spare = () => ready.size + asked.size + pool.length;
  const onCard = (frame: number, now: number) => {
    for (const held of lent.values()) if (held.frame === frame && held.version === now) return true;
    return false;
  };

  /**
   * A buffer to compose into: a free one, one holding a frame not wanted or a frame as it no longer stands, or a new
   * one while under the limit. A wanted frame that changed since it was composed cannot be taken, so its buffer is
   * given up too: kept, three such frames at the limit held the window shut for good.
   */
  function buffer(): FrameData | null | false {
    const free = pool.pop();
    if (free) return free;
    for (const [frame, entry] of ready) {
      if (wanted.includes(frame) && entry.version === version(frame)) continue;
      ready.delete(frame);
      return entry.data;
    }
    return spare() < limit ? null : false;
  }

  function prepare(frames: readonly number[]): void {
    wanted = frames;
    const offThread = composer().offThread;
    for (const frame of frames) {
      const now = version(frame);
      if (ready.get(frame)?.version === now || asked.get(frame) === now || onCard(frame, now)) continue;
      if (offThread && asked.size >= ASKED) return;
      const into = buffer();
      if (into === false) return;
      asked.set(frame, now);
      composer().compose(frame, now, into);
    }
  }

  return {
    prepare,
    ready(frame) {
      const now = version(frame);
      return ready.get(frame)?.version === now || onCard(frame, now);
    },
    take(frame) {
      const entry = ready.get(frame);
      if (!entry || entry.version !== version(frame)) return null;
      ready.delete(frame);
      lent.set(entry.data, { frame, version: entry.version });
      return entry;
    },
    recycle(data, reuse = true) {
      lent.delete(data);
      // One buffer beyond the limit is kept to compose the next frame into: refused, the next frame asked was
      // composed into a new one, 28 MB made and collected a data frame at M2.
      if (reuse && !cleared && fits(data) && (spare() < limit || pool.length === 0)) pool.push(data);
    },
    frame(frame) {
      // As it stands now if a buffer holds that, else as the buffer on screen holds it: a reader on the CPU (a
      // pick) wants the atoms where they are drawn, and a frame still arriving is composed again as it does.
      let source: FrameData | null = null;
      let made = -1;
      const consider = (data: FrameData, held: number) => {
        if (held > made) (source = data), (made = held);
      };
      const known = ready.get(frame);
      if (known) consider(known.data, known.version);
      for (const [data, held] of lent) if (held.frame === frame) consider(data, held.version);
      if (!source) return null;
      if (xyz && xyz.frame === frame && xyz.version === made) return xyz.data;
      const from = source as FrameData;
      const out = xyz?.data ?? new Float32Array(sites * 3);
      recordMainLoop("frame");
      // A packed frame's xyz decoded from its integers, as its texture's floats would be.
      const packing = from instanceof ArrayBuffer && packed ? packingOf(from, texels, packed.tiles) : null;
      if (packing) decodeXyz(out, packing, packed!);
      else if (from instanceof Float32Array) {
        for (let site = 0; site < sites; site += 1) {
          out[site * 3] = from[site * 4];
          out[site * 3 + 1] = from[site * 4 + 1];
          out[site * 3 + 2] = from[site * 4 + 2];
        }
      }
      xyz = { frame, version: made, data: out };
      return out;
    },
    composed(frame, made, data, boxes) {
      if (asked.get(frame) === made) asked.delete(frame);
      if (cleared) return;
      if (made !== version(frame)) pool.push(data);
      else {
        const before = ready.get(frame);
        if (before) pool.push(before.data);
        ready.set(frame, { version: made, data, boxes });
      }
      while (spare() > limit + 1 && pool.length) pool.pop();
      // Off the page's thread the next frame wanted is asked for as this one comes back, so the composer is never
      // idle, and whoever waits on a frame hears it. On it, the frame is composed inside the asking and taken there.
      if (!composer().offThread) return;
      prepare(wanted);
      for (const listener of listeners) listener();
    },
    onComposed(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    get bytes() {
      return spare() * frameBytes + (xyz ? sites * 12 : 0);
    },
    clear() {
      cleared = true;
      ready.clear();
      asked.clear();
      lent.clear();
      pool.length = 0;
      listeners.clear();
      xyz = null;
    },
  };
}

/** Frames `sites × 3` kept for readers on the CPU; fewer for a large run, never under four (a curve reads four). */
const CPU_FRAMES = 6;
const CPU_BYTES = 64 * 1024 * 1024;

/**
 * Frames `sites × 3` for readers on the CPU (a pick, a still's coordinates, a scene rebuilt while playing): composed
 * on the page where the pieces are, taken out of a buffer on the page where they are not, and, where no buffer
 * holds the frame, the pyramid's preview of it (`preview`).
 */
export function cpuFrames(
  sites: number,
  version: (frame: number) => number,
  texels: TexelWindow,
  composer: Composer,
  preview: PieceHold | null,
): { frame(frame: number): Float32Array; readonly bytes: number; readonly limit: number; clear(): void } {
  const kept = new Map<number, { version: number; data: Float32Array }>();
  const limit = Math.max(4, Math.min(CPU_FRAMES, Math.floor(CPU_BYTES / (sites * 12))));
  return {
    limit,
    get bytes() {
      return kept.size * sites * 12;
    },
    frame(frame) {
      const current = version(frame);
      const known = kept.get(frame);
      if (known) {
        // Last used, last forgotten: a curve holds four frames at once.
        kept.delete(frame);
        kept.set(frame, known);
        if (known.version === current) return known.data;
      }
      const texelled = composer.offThread ? texels.frame(frame) : null;
      if (texelled) return texelled;
      // Composed into the array of the frame it replaces, the one used longest ago once the limit is held: at a
      // million sites a fresh one is 13 MB a data frame for the collector.
      let into = known?.data;
      if (!into && kept.size >= limit) {
        const oldest = kept.keys().next().value!;
        into = kept.get(oldest)!.data;
        kept.delete(oldest);
      }
      const data = into ?? new Float32Array(sites * 3);
      if (!composer.composeHere(frame, data, 3)) {
        recordMainLoop("compose");
        preview?.compose(frame, data, 3);
      }
      kept.set(frame, { version: current, data });
      return data;
    },
    clear: () => kept.clear(),
  };
}
