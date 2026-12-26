import { resourcePath } from "../library/source";
import type { Source } from "../core/source-types";
import type { SceneDocument } from "../types";
import { blocksOf, pageOf, type ScenePieces } from "../core/pieces";
import { loadReader, type NamedBytes, type Request } from "./reader";

export type { NamedBytes };

/** A file read into what `mount` takes: `mount(element, file.scene, file)`. */
export interface OpenedFile {
  scene: SceneDocument;
  /** How many frames the file holds; a structure is one. */
  frames: number;
  /** Answers the pages of a large scene and the frames of a run. */
  source: Source;
  /** A run whose cell changes: each frame a scene of its own, in its cell damped over `cellDamping` frames. */
  run?: { frames: number; scene(frame: number, options?: { cellDamping: number }): Promise<SceneDocument> };
  /** Give back the memory a run is read from; its frames can no longer be asked for. */
  close(): void;
}

export interface OpenOptions {
  /** The structure an XTC moves, which names no elements of its own. */
  topology?: NamedBytes;
}

interface Asking { ask(request: Request): Promise<ArrayBuffer>; end(): void }

const WASM = new URL("./cavitas.wasm", import.meta.url).href;

/** Read a structure or a run from its bytes; `name` is the file's, which says its format. */
export async function open(bytes: ArrayBuffer | Uint8Array, name: string, options: OpenOptions = {}): Promise<OpenedFile> {
  const reader = typeof Worker === "undefined" ? await here() : inWorker();
  const pages = new Map<string, ArrayBuffer>();
  let ended: Error | undefined;
  let last: Promise<unknown> = Promise.resolve();
  /** One request at a time, so one no longer wanted is dropped before it is worked on. */
  const ask = (request: Request, signal?: AbortSignal): Promise<ArrayBuffer> => {
    const answer = last.then(() => {
      signal?.throwIfAborted();
      if (ended) throw ended;
      return reader.ask(request);
    });
    last = answer.catch(() => {});
    return answer;
  };
  const end = (why: string) => { ended ??= new Error(why); reader.end(); };
  const json = async (request: Request) => JSON.parse(new TextDecoder().decode(await ask(request)));

  let opened: { frames: number; changing: boolean; pages: string[]; scene: SceneDocument };
  try {
    opened = await json({ ask: "open", file: { bytes, name }, topology: options.topology });
    for (const path of opened.pages) pages.set(path, await ask({ ask: "resource", path }));
  } catch (error) {
    end(`cavitas: ${name} was not opened.`);
    throw error;
  }
  const { scene, frames, changing } = opened;
  if (frames === 1) end(`cavitas: ${name} is one structure and has no frames to read.`);
  // Mounting fills the scene's own columns from the pages (`core/pieces.ts`): from then on a page is cut from its column, and is not kept beside it.
  const rows = (scene as { pieces?: ScenePieces }).pieces?.rows ?? 1;
  const columns = new Map(blocksOf(scene as unknown as Record<string, unknown>).map(({ block }) => [`scene/${block.piece}`, block]));
  const columnOf = (path: string) => columns.get(path.slice(0, path.lastIndexOf("/")));
  const letGo = () => { for (const path of pages.keys()) if (columnOf(path)?.values) pages.delete(path); };
  const page = (path: string): ArrayBuffer | undefined => {
    const column = columnOf(path);
    if (column?.values) return pageOf(column, Number(path.slice(path.lastIndexOf("/") + 1)), rows);
    setTimeout(letGo);
    return pages.get(path)?.slice(0);
  };
  return {
    scene,
    frames,
    source: {
      async read(key, signal) {
        signal.throwIfAborted();
        if (key.kind === "polyhedra") throw new Error("a file opened in the browser has none: they are built by cavitas in Python and by the app");
        const path = resourcePath(key);
        const found = page(path) ?? await ask({ ask: "resource", path }, signal);
        signal.throwIfAborted();
        return found;
      },
      info: () => ({ randomAccess: true, latency: "memory" }),
    },
    ...(changing && { run: { frames, scene: (frame: number, { cellDamping } = { cellDamping: 1 }) => json({ ask: "frame", frame, damping: cellDamping }) } }),
    close: () => end(`cavitas: ${name} was closed; open it again to read its frames.`),
  };
}

async function here(): Promise<Asking> {
  let reader: Awaited<ReturnType<typeof loadReader>> | undefined = await loadReader(WASM);
  return { ask: async (request) => reader!(request), end() { reader = undefined; } };
}

function inWorker(): Asking {
  const worker = new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module" });
  worker.postMessage(WASM);
  let settle: { resolve(answer: ArrayBuffer): void; reject(error: Error): void } | undefined;
  worker.onmessage = ({ data }: MessageEvent<ArrayBuffer | string>) => typeof data === "string" ? settle?.reject(new Error(data)) : settle?.resolve(data);
  worker.onerror = (event) => { event.preventDefault(); settle?.reject(new Error(`cavitas: the reader's worker failed (${event.message || "its file did not load"}); serve the package's files from the page's own address.`)); };
  return {
    ask: (request) => new Promise((resolve, reject) => { settle = { resolve, reject }; worker.postMessage(request); }),
    end() { worker.terminate(); settle?.reject(new Error("cavitas: the file was closed while it was being read.")); },
  };
}
