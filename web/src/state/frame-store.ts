import { htmlBoot } from "./html-boot";
/**
 * The fetched frames kept on the viewing machine (`spec/rendering/trajectories.md`, `spec/panel/cache-tab.md`).
 *
 * Every piece a streamed run fetches is written to the store as it arrives, and asked of the store before the
 * kernel, so a stretch played once replays, and reloads, from the browser's disk. The in-memory hold
 * (`stream.ts`) keeps its bound; a piece it gives up is already here. Nothing here removes a piece: only
 * `clearRuns`, which the Cache app calls.
 *
 * A run is filed under `<identity>-<layout>` (`cavitas/studio/run_identity.py`): its input's digest and how the
 * kernel cut it. A piece is a file named by its locator and its length, `chunk-12-5.205312`, so a listing of a
 * run says what it holds and how large without reading a byte. `run.json` beside the pieces says what the run
 * is and when a page last used it.
 */

import { create } from "zustand";
import { nextTask, readTurn, whenIdle } from "./frame-store-turns";
import { indexedDbBackend, opfsBackend, windowBackend, type StoreBackend, type StoreKind } from "./frame-store-backends";

/** What the stream document says names its run (`cavitas/studio/stream_store.py`); absent for a run with no `RunId`, which is not kept. */
export interface StreamRun {
  identity: string;
  layout: string;
  title: string;
}

/** The run's frames and how they are cut, for the frames a listing covers. */
export interface RunShape {
  count: number;
  sites: number;
  groups: number;
  span: number;
}

export interface RunRecord extends StreamRun, RunShape {
  /** When a page last read or wrote a piece of the run, in ms since the epoch. */
  used: number;
}

export type StoreStatus = "unopened" | "opening" | "ready" | "full" | "failed" | "refused";

interface FrameStoreState {
  status: StoreStatus;
  kind: StoreKind | null;
  /** What the browser said when it refused, filled, or failed a write. */
  reason: string;
  /** The runs open on this page, by folder; and how many runs on screen have no identity. */
  onScreen: string[];
  unnamed: number;
  /** Pieces not kept because the disk fell behind the link by more than the queue's bound, and not written since. */
  skipped: number;
}

export const useFrameStore = create<FrameStoreState>(() => ({ status: "unopened", kind: null, reason: "", onScreen: [], unnamed: 0, skipped: 0 }));

export const RECORD = "run.json";
/**
 * Writes waiting on the disk may hold this much. A piece past it waits in memory's hold and is written once the
 * queue has room, or as memory gives it up; one memory gave up unwritten is written when it next arrives.
 */
const QUEUED_BYTES = 128 * 1024 * 1024;
let queueBound = QUEUED_BYTES;
const WRITERS = 4;
/** How often a run's last use is written while it is used. */
const TOUCH_MS = 30_000;

export const runFolder = (run: StreamRun) => `${run.identity}-${run.layout}`;

/** A piece's file: its locator (`chunk/12/5` as `chunk-12-5`) and its length. */
export const fileOf = (path: string, bytes: number) => `${path.replaceAll("/", "-")}.${bytes}`;

/** A file's locator, kind, numbers and length; null for anything that is not a piece. */
export function parseFile(name: string): { path: string; kind: string; first: number; second: number; bytes: number } | null {
  const found = /^(chunk|frame|whole|boxes|shifts|gaps)-(\d+)-(\d+)\.(\d+)$/.exec(name);
  if (!found) return null;
  const [, kind, first, second, bytes] = found;
  return { path: `${kind}/${first}/${second}`, kind, first: Number(first), second: Number(second), bytes: Number(bytes) };
}

const said = (error: unknown) => (error instanceof Error ? `${error.name === "Error" ? "" : `${error.name}: `}${error.message}` : String(error));

let opened: Promise<StoreBackend | null> | null = null;

/** The store this page keeps frames in, opened once: its own OPFS, its IndexedDB, or its window's. */
export function frameStore(): Promise<StoreBackend | null> {
  if (opened) return opened;
  useFrameStore.setState({ status: "opening" });
  opened = (async () => {
    const forced = htmlBoot<StoreKind | "none">("__CAVITAS_FRAME_STORE__");
    const tries: [StoreKind, () => Promise<StoreBackend>][] = [
      ["opfs", opfsBackend],
      ["indexeddb", indexedDbBackend],
    ];
    if (typeof window !== "undefined" && window.parent !== window) tries.push(["window", () => windowBackend(window.parent)]);
    const reasons: string[] = [];
    for (const [kind, make] of tries) {
      if (forced && forced !== kind) continue;
      try {
        const backend = await make();
        useFrameStore.setState({ status: "ready", kind: backend.kind, reason: "" });
        return backend;
      } catch (error) {
        reasons.push(said(error));
      }
    }
    useFrameStore.setState({ status: "refused", kind: null, reason: reasons.at(-1) ?? "the page was told not to keep frames" });
    return null;
  })();
  return opened;
}

/** Use a store already made, as a test does, with the queue's bound it sets. */
export function adoptBackend(backend: StoreBackend | null, queueBytes = QUEUED_BYTES): void {
  opened = Promise.resolve(backend);
  queueBound = queueBytes;
  useFrameStore.setState({ status: backend ? "ready" : "refused", kind: backend?.kind ?? null, reason: backend ? "" : "refused by the test", skipped: 0 });
  runs.clear();
  unkept.clear();
}

const writable = () => useFrameStore.getState().status === "ready";

function failed(error: unknown): void {
  const quota = (error as { name?: string } | null)?.name === "QuotaExceededError";
  if (writable()) useFrameStore.setState({ status: quota ? "full" : "failed", reason: said(error) });
}

/**
 * A piece the in-memory hold still has, as the kernel sent it: its length, and its bytes, rebuilt when written
 * (by a worker, for a run composed off the page's thread); null if the hold gave it up meanwhile.
 */
export interface HeldPiece {
  length: number;
  bytes(): ArrayBuffer | null | Promise<ArrayBuffer | null>;
}

export type Hold = (path: string) => HeldPiece | null;

/** Each run's pieces, by folder, that the disk fell behind on and that are not written yet; `skipped` counts them. */
const unkept = new Map<string, Set<string>>();

function recount(): void {
  let skipped = 0;
  for (const paths of unkept.values()) skipped += paths.size;
  if (skipped !== useFrameStore.getState().skipped) useFrameStore.setState({ skipped });
}

/** One run's files as a page holds them open: which pieces are kept, and its record. */
class OpenRun {
  /** The pieces kept or on their way to the store, which a read asks for. */
  readonly files = new Map<string, string>();
  /** The pieces on the store's disk as far as this page knows: found when the run was opened, and written since. */
  readonly stored = new Map<string, string>();
  /** Whether `stored` has been read from the store, so a listing may take it from here. */
  known = false;
  readonly ready: Promise<StoreBackend | null>;
  users = 0;
  private touched = 0;
  private queue: (() => Promise<void>)[] = [];
  private writing = 0;
  private queued = 0;
  /** The pieces skipped for the queue's bound that memory still holds, written from there once it has room. */
  private readonly backlog = new Set<string>();
  readonly holds = new Set<Hold>();
  private refilling = false;

  constructor(
    readonly folder: string,
    private readonly record: RunRecord,
  ) {
    this.ready = frameStore().then(async (backend) => {
      if (!backend) return null;
      try {
        for (const name of await backend.names(folder)) {
          const piece = parseFile(name);
          if (piece && !this.files.has(piece.path)) this.files.set(piece.path, name);
          if (piece) this.stored.set(piece.path, name);
        }
      } catch (error) {
        failed(error);
        return null;
      }
      this.known = true;
      if (this.files.size) this.touch(backend, true);
      return backend;
    });
  }

  /** The piece's bytes from the store, or null: not kept, the store unusable, or a file of the wrong length. */
  async read(path: string, signal: AbortSignal): Promise<ArrayBuffer | null> {
    const backend = await this.ready;
    if (!backend || !this.files.has(path)) return null;
    const done = await readTurn();
    try {
      const name = this.files.get(path);
      if (signal.aborted || !name) return null;
      try {
        const bytes = await backend.read(this.folder, name);
        if (!bytes || bytes.byteLength !== parseFile(name)!.bytes) {
          // Gone, or cut short (a write that failed half way): fetched again, and kept again as it arrives.
          if (this.files.get(path) === name) this.files.delete(path);
          this.stored.delete(path);
          return null;
        }
        this.touch(backend);
        return bytes;
      } catch {
        return null;
      }
    } finally {
      done();
    }
  }

  /**
   * Keep a piece that arrived from the kernel, behind the page's own work; past the queue's bound, from memory later.
   * `handedOn`: the bytes go to a worker that composes the frames, transferred, so they are gone from the page
   * before the disk takes them; the worker packs them back from what it holds (`HeldPiece`) when they are written,
   * at once if memory gives the piece up before its turn. Written from `bytes` as they were, a transfer during the
   * write left an empty file under the piece's name.
   */
  write(path: string, bytes: ArrayBuffer, handedOn = false): void {
    if (this.files.has(path) || !writable()) return;
    let early: ReturnType<HeldPiece["bytes"]> | null = null;
    const fromHold = () => (early ??= this.held(path)?.bytes() ?? null);
    if (handedOn) this.handedOn.set(path, fromHold);
    const queued = this.enqueue(path, bytes.byteLength, async () => {
      // The stream puts the piece in its hold once this fetch has returned to it: a task later, it is there.
      if (handedOn && !early) await nextTask();
      this.handedOn.delete(path);
      return handedOn ? fromHold() : bytes;
    });
    if (queued) return;
    this.handedOn.delete(path);
    this.backlog.add(path);
    this.notKept().add(path);
    recount();
  }

  /** Keep a piece the background fill fetched, never held in memory: true once it is on the disk. */
  keep(path: string, bytes: ArrayBuffer): Promise<boolean> {
    return new Promise((resolve) => {
      if (!this.enqueue(path, bytes.byteLength, () => bytes, resolve)) resolve(false);
    });
  }

  /** Whether the store has the piece, or it is on its way there or waiting in memory to be written. */
  covers(path: string): boolean {
    return this.files.has(path) || this.backlog.has(path);
  }

  /** Pieces queued whose bytes may have been handed on, and how to have them back from memory. */
  private readonly handedOn = new Map<string, () => unknown>();

  /** Memory is giving a piece up: one still waiting is written now if the queue has room, else it stays not kept. */
  leaving(path: string, hold: Hold = this.held): void {
    this.handedOn.get(path)?.();
    if (!this.backlog.delete(path)) return;
    const piece = hold(path);
    if (piece) this.enqueue(path, piece.length, () => piece.bytes());
  }

  private readonly held: Hold = (path) => {
    for (const hold of this.holds) {
      const piece = hold(path);
      if (piece) return piece;
    }
    return null;
  };

  private notKept(): Set<string> {
    const known = unkept.get(this.folder);
    if (known) return known;
    const made = new Set<string>();
    unkept.set(this.folder, made);
    return made;
  }

  /** Queue a piece's write if the queue has room for it; false when it has not. */
  private enqueue(path: string, length: number, bytes: HeldPiece["bytes"], done?: (kept: boolean) => void): boolean {
    if (this.files.has(path) || !writable()) return done?.(false), true;
    if (this.queued + length > queueBound) return false;
    this.backlog.delete(path);
    const name = fileOf(path, length);
    this.files.set(path, name);
    this.queued += length;
    this.queue.push(async () => {
      const backend = await this.ready;
      this.queued -= length;
      if (!backend || !writable()) return void (this.files.delete(path), done?.(false));
      try {
        const made = await bytes();
        if (!made) {
          // Gone from memory before it could be written: not kept, and counted so, until it arrives again.
          this.files.delete(path);
          this.notKept().add(path);
          return void (done?.(false), recount());
        }
        await backend.write(this.folder, name, made);
        if (this.files.get(path) === name) this.stored.set(path, name);
        this.touch(backend);
        if (unkept.get(this.folder)?.delete(path)) recount();
        done?.(true);
      } catch (error) {
        this.files.delete(path);
        failed(error);
        done?.(false);
      }
    });
    this.drain();
    return true;
  }

  private drain(): void {
    while (this.writing < WRITERS && this.queue.length) {
      const next = this.queue.shift()!;
      this.writing += 1;
      void next().finally(() => {
        this.writing -= 1;
        this.drain();
        this.refill();
      });
    }
  }

  /** Move what memory still holds of the backlog into the queue as it has room, when the page is idle. */
  private refill(): void {
    if (this.refilling || !this.backlog.size) return;
    this.refilling = true;
    whenIdle(() => {
      this.refilling = false;
      for (const path of this.backlog) {
        if (!writable()) return;
        const piece = this.held(path);
        if (!piece) this.backlog.delete(path);
        else if (!this.enqueue(path, piece.length, () => piece.bytes())) return;
      }
    });
  }

  /** A page holding the run goes: what its memory holds of the backlog is written now, as the queue allows. */
  release(hold: Hold): void {
    for (const path of [...this.backlog]) if (hold(path)) this.leaving(path, hold);
    this.holds.delete(hold);
    for (const path of this.backlog) if (!this.held(path)) this.backlog.delete(path);
  }

  /** Write the record with the time of this use, at most every `TOUCH_MS`. */
  touch(backend: StoreBackend, now = false): void {
    const at = Date.now();
    if (!now && at - this.touched < TOUCH_MS) return;
    this.touched = at;
    if (!this.files.size || !writable()) return;
    const text = JSON.stringify({ ...this.record, used: at });
    void backend.write(this.folder, RECORD, new TextEncoder().encode(text).buffer as ArrayBuffer).catch(failed);
  }

  /** The run's record as a listing shows it: its last use is this page's. */
  listed(): RunRecord {
    return { ...this.record, used: Math.max(this.record.used, this.touched) };
  }

  forget(): void {
    this.files.clear();
    this.stored.clear();
    this.backlog.clear();
    this.touched = 0;
  }
}

const runs = new Map<string, OpenRun>();

export type Fetcher = ((path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>) & {
  /** Where pieces skipped for the queue's bound are written from: the page's in-memory hold. */
  holding(hold: Hold): void;
  /** Memory is giving a piece up; called before it is dropped. */
  leaving(path: string): void;
  /** Whether the piece is on the store's disk, so it can be given up from memory and read back. */
  kept(path: string): boolean;
  /** Resolves once the page has read what the store keeps of the run. */
  known(): Promise<void>;
  /** Whether the background fill should fetch the piece: the store can keep it and has it nowhere. */
  missing(path: string): boolean;
  /** Fetch a piece from the kernel straight into the store, never into memory: its bytes once kept, else null. */
  fill(path: string, signal: AbortSignal, from: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>): Promise<number | null>;
  /** Bytes the browser lets this origin use beyond what it uses (Infinity when it does not say); null when it keeps nothing. */
  room(): Promise<number | null>;
  close(): void;
};

/**
 * `network` with the store in front of it: a piece kept is read from the store, one not kept is fetched and
 * kept. A run with no identity, or a store that cannot be used, fetches as before.
 */
export function storedFetcher(
  network: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>,
  run: StreamRun | undefined,
  shape: RunShape,
  handsOn: (path: string) => boolean = () => false,
): Fetcher {
  if (!run) {
    useFrameStore.setState((state) => ({ unnamed: state.unnamed + 1 }));
    return Object.assign((path: string, signal: AbortSignal) => network(path, signal), {
      holding() {},
      leaving() {},
      kept: () => false,
      known: () => Promise.resolve(),
      missing: () => false,
      fill: () => Promise.resolve(null),
      room: () => Promise.resolve(null),
      close: () => useFrameStore.setState((state) => ({ unnamed: state.unnamed - 1 })),
    });
  }
  const folder = runFolder(run);
  const open = runs.get(folder) ?? new OpenRun(folder, { ...run, ...shape, used: Date.now() });
  runs.set(folder, open);
  open.users += 1;
  useFrameStore.setState((state) => ({ onScreen: [...state.onScreen, folder] }));
  let closed = false;
  let hold: Hold | null = null;
  const fetcher = async (path: string, signal: AbortSignal) => {
    const kept = await open.read(path, signal);
    if (kept) await nextTask();
    if (signal.aborted) return null;
    if (kept) return kept;
    const bytes = await network(path, signal);
    if (bytes && !closed) open.write(path, bytes, handsOn(path));
    return bytes;
  };
  return Object.assign(fetcher, {
    holding(given: Hold) {
      hold = given;
      open.holds.add(given);
    },
    kept: (path: string) => !closed && writable() && open.stored.has(path),
    known: () => open.ready.then(() => undefined),
    missing: (path: string) => !closed && open.known && writable() && !open.covers(path),
    async fill(path: string, signal: AbortSignal, from = network) {
      const bytes = await from(path, signal);
      return bytes && !closed && (await open.keep(path, bytes)) ? bytes.byteLength : null;
    },
    async room() {
      const backend = await open.ready;
      if (!backend) return null;
      const { usage, quota } = await backend.estimate(false);
      return quota > 0 ? quota - usage : Infinity;
    },
    leaving(path: string) {
      if (!closed) open.leaving(path);
    },
    close() {
      if (closed) return;
      closed = true;
      if (hold) open.release(hold);
      open.users -= 1;
      if (!open.users) runs.delete(folder);
      useFrameStore.setState((state) => {
        const onScreen = [...state.onScreen];
        onScreen.splice(onScreen.indexOf(folder), 1);
        return { onScreen };
      });
    },
  });
}

/** The runs open on this page whose files it has read, as it knows them now: no read of the store. */
export function keptHere(): { folder: string; record: RunRecord; names: string[] }[] {
  return [...runs.values()].filter((open) => open.known && open.stored.size).map((open) => ({ folder: open.folder, record: open.listed(), names: [...open.stored.values()] }));
}

/**
 * Remove one run's pieces, or every run's: the only way a kept piece goes. A run playing goes on, fetching and
 * keeping again; a store that was full may be written again.
 */
export async function clearRuns(folder: string | null): Promise<void> {
  const backend = await frameStore();
  if (!backend) return;
  await backend.remove(folder);
  for (const [name, open] of runs) if (folder === null || name === folder) open.forget();
  if (folder === null) unkept.clear();
  else unkept.delete(folder);
  recount();
  const { status } = useFrameStore.getState();
  if (status === "full" || status === "failed") useFrameStore.setState({ status: "ready", reason: "" });
}
