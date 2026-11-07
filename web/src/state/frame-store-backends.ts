/**
 * Where the frame store (`frame-store.ts`) keeps its files: the page's private file system, its IndexedDB, the
 * window holding a sandboxed frame, or memory for a test. Each is the same seven operations on named byte files
 * filed under a run; nothing here knows what a piece is.
 *
 * The window's half is `cavitas/studio/frame_store_host.py`, which keeps the same store on the notebook's origin
 * and answers `{cavitas: "frame-store"}` messages with these operations.
 */

export type StoreKind = "opfs" | "indexeddb" | "window" | "memory";

export interface StoreEstimate {
  /** Bytes the origin uses, of everything it keeps. */
  usage: number;
  /** Bytes the browser allows the origin. */
  quota: number;
  /** Whether the browser keeps the origin's storage through storage pressure. */
  persisted: boolean;
}

export interface StoreBackend {
  readonly kind: StoreKind;
  /** The runs kept, by their directory names. */
  runs(): Promise<string[]>;
  /** The files a run holds; none for a run never written. */
  names(run: string): Promise<string[]>;
  /** A file's bytes, or null when it is not there. */
  read(run: string, name: string): Promise<ArrayBuffer | null>;
  write(run: string, name: string, bytes: ArrayBuffer): Promise<void>;
  /** Remove one run's files, or every run's with null. */
  remove(run: string | null): Promise<void>;
  /** What the origin uses and may use; `persist` first asks the browser to keep it. */
  estimate(persist?: boolean): Promise<StoreEstimate>;
}

const ROOT = "cavitas-frames";

const missing = (error: unknown) => error instanceof DOMException && (error.name === "NotFoundError" || error.name === "TypeMismatchError");

async function estimateOf(persist: boolean): Promise<StoreEstimate> {
  const storage = navigator.storage;
  const persisted = persist && storage?.persist ? await storage.persist().catch(() => false) : await (storage?.persisted?.() ?? Promise.resolve(false)).catch(() => false);
  const { usage = 0, quota = 0 }: StorageEstimate = (await storage?.estimate?.().catch(() => ({}))) ?? {};
  return { usage, quota, persisted };
}

interface Listable {
  entries(): AsyncIterable<[string, FileSystemHandle]>;
}

/** The page origin's private file system: a directory a run under `cavitas-frames`, a file a piece. */
export async function opfsBackend(): Promise<StoreBackend> {
  if (!navigator.storage?.getDirectory) throw new Error("the browser has no private file system");
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(ROOT, { create: true });
  const folders = new Map<string, FileSystemDirectoryHandle>();
  const folder = async (run: string, create: boolean) => {
    const known = folders.get(run);
    if (known) return known;
    const made = await root.getDirectoryHandle(run, { create });
    folders.set(run, made);
    return made;
  };
  const listed = async (handle: FileSystemDirectoryHandle, kind: FileSystemHandleKind) => {
    const out: string[] = [];
    for await (const [name, entry] of (handle as unknown as Listable).entries()) if (entry.kind === kind) out.push(name);
    return out;
  };
  return {
    kind: "opfs",
    runs: () => listed(root, "directory"),
    async names(run) {
      try {
        return await listed(await folder(run, false), "file");
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
    async read(run, name) {
      try {
        const file = await (await (await folder(run, false)).getFileHandle(name)).getFile();
        return await file.arrayBuffer();
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async write(run, name, bytes) {
      let handle: FileSystemFileHandle;
      try {
        handle = await (await folder(run, true)).getFileHandle(name, { create: true });
      } catch (error) {
        // A run cleared since its folder was looked up: look it up again, made anew.
        if (!missing(error)) throw error;
        folders.delete(run);
        handle = await (await folder(run, true)).getFileHandle(name, { create: true });
      }
      const writable = await handle.createWritable();
      try {
        await writable.write(bytes);
        await writable.close();
      } catch (error) {
        await writable.abort().catch(() => {});
        throw error;
      }
    },
    async remove(run) {
      const gone = run === null ? await listed(root, "directory") : [run];
      for (const name of gone) {
        folders.delete(name);
        await root.removeEntry(name, { recursive: true }).catch((error) => {
          if (!missing(error)) throw error;
        });
      }
    },
    estimate: (persist = false) => estimateOf(persist),
  };
}

const request = <T>(asked: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = () => reject(asked.error);
  });

/** IndexedDB, for a browser with no private file system: one record a piece, keyed `[run, name]`. */
export async function indexedDbBackend(): Promise<StoreBackend> {
  if (typeof indexedDB === "undefined") throw new Error("the browser has no IndexedDB");
  const opening = indexedDB.open(ROOT, 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore("pieces");
  const db = await request(opening);
  const store = (mode: IDBTransactionMode) => db.transaction("pieces", mode).objectStore("pieces");
  const within = (run: string) => IDBKeyRange.bound([run, ""], [run, "￿"]);
  const done = (transaction: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = transaction.onerror = () => reject(transaction.error);
    });
  return {
    kind: "indexeddb",
    async runs() {
      const keys = (await request(store("readonly").getAllKeys())) as [string, string][];
      return [...new Set(keys.map(([run]) => run))];
    },
    async names(run) {
      return ((await request(store("readonly").getAllKeys(within(run)))) as [string, string][]).map(([, name]) => name);
    },
    async read(run, name) {
      return ((await request(store("readonly").get([run, name]))) as ArrayBuffer | undefined) ?? null;
    },
    async write(run, name, bytes) {
      const pieces = store("readwrite");
      pieces.put(bytes, [run, name]);
      await done(pieces.transaction);
    },
    async remove(run) {
      const pieces = store("readwrite");
      if (run === null) pieces.clear();
      else pieces.delete(within(run));
      await done(pieces.transaction);
    },
    estimate: (persist = false) => estimateOf(persist),
  };
}

/** The window holding a sandboxed frame, which keeps the store on its own origin; refused if it does not answer. */
export async function windowBackend(target: Window, wait = 1500): Promise<StoreBackend> {
  let next = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (event.source !== target || data?.cavitas !== "frame-store" || !pending.has(data.id)) return;
    const waiting = pending.get(data.id)!;
    pending.delete(data.id);
    if (data.ok) waiting.resolve(data.value);
    else waiting.reject(Object.assign(new Error(data.error?.message ?? "the window's store failed"), { name: data.error?.name ?? "Error" }));
  });
  const ask = <T>(op: string, fields: Record<string, unknown> = {}, transfer: Transferable[] = []) =>
    new Promise<T>((resolve, reject) => {
      const id = (next += 1);
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      target.postMessage({ cavitas: "frame-store", id, op, ...fields }, "*", transfer);
    });
  const kind = await Promise.race([
    ask<StoreKind>("hello"),
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("this sandboxed frame has no window beside it that keeps them")), wait)),
  ]);
  if (kind !== "opfs" && kind !== "indexeddb") throw new Error("the window beside this frame has no storage of its own either");
  return {
    kind: "window",
    runs: () => ask("runs"),
    names: (run) => ask("names", { run }),
    read: (run, name) => ask("read", { run, name }),
    write(run, name, bytes) {
      // A copy crosses, so the page keeps what it is reading.
      const copy = bytes.slice(0);
      return ask("write", { run, name, bytes: copy }, [copy]);
    },
    remove: (run) => ask("remove", { run }),
    estimate: (persist = false) => ask("estimate", { persist }),
  };
}

/** Files in memory, for a test; `quota` makes a write past it fail as a full disk does. */
export function memoryBackend(quota = Infinity): StoreBackend & { files: Map<string, Map<string, ArrayBuffer>> } {
  const files = new Map<string, Map<string, ArrayBuffer>>();
  const used = () => [...files.values()].reduce((sum, run) => sum + [...run.values()].reduce((bytes, file) => bytes + file.byteLength, 0), 0);
  return {
    kind: "memory",
    files,
    runs: async () => [...files.keys()],
    names: async (run) => [...(files.get(run)?.keys() ?? [])],
    read: async (run, name) => files.get(run)?.get(name)?.slice(0) ?? null,
    async write(run, name, bytes) {
      if (used() + bytes.byteLength > quota) throw new DOMException("the test's quota is spent", "QuotaExceededError");
      if (!files.has(run)) files.set(run, new Map());
      files.get(run)!.set(name, bytes.slice(0));
    },
    async remove(run) {
      if (run === null) files.clear();
      else files.delete(run);
    },
    estimate: async () => ({ usage: used(), quota: Number.isFinite(quota) ? quota : 0, persisted: false }),
  };
}
