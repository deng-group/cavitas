import type { Source } from "../core/source-types";
import { decodePolyhedra } from "../document/codec";
import { hasPieces, loadPieces } from "../document/pieces";
import { sitesOf } from "../document/sites";
import type { SceneDocument } from "../types";
import type { Runtime } from "./runtime";
import { pieceFetcher } from "./stream-fetch";
import { useScene } from "./store";

/**
 * Polyhedra a scene was opened without, fetched the first time they are shown (`spec/desktop/launch.md`,
 * `spec/rendering/scene-document.md`).
 *
 * The app and a live Python `View` open a large scene with `polyhedraBuilt: false` and no polyhedra: building them was most of a
 * million-site open. When `showPolyhedra` turns on, the scene's own source is asked for `polyhedra.json`, which
 * the session builds once. The reply is the document's packed `polyhedra` block, whose large columns are pages
 * under the scene's token. It is loaded as the scene's pages are, admitted only through the codec's polyhedra
 * decoder, and then replaces the empty list.
 *
 * A reply for a scene since replaced is dropped. A failed one leaves the scene drawn, names the scene and the route,
 * and is asked for again the next time polyhedra are turned on.
 */
/** Each runtime's way to load its scene's deferred polyhedra, while it is watched. */
const loaders = new WeakMap<Runtime, () => Promise<void>>();

/**
 * Watch `runtime`'s scene and fetch its polyhedra when they are first shown. They are asked for through the scene's
 * source (the app, a library mount), or else through the transport its pages came by (`pieces`: Python's served
 * route or the notebook's comm), at `polyhedra.json` under the scene's token.
 */
export function watchLazyPolyhedra(runtime: Runtime, pieces?: { token: string; urls: string[] }): () => void {
  const source = runtime.boot.__CAVITAS_SOURCE__ as Source | undefined;
  const fetchPiece = !source && pieces ? pieceFetcher(pieces, runtime) : null;
  if (!source && !fetchPiece) return () => {};
  const store = useScene.of(runtime);
  let asked: SceneDocument | null = null;
  let loading: Promise<void> | null = null;
  const abort = new AbortController();
  const read = async (signal: AbortSignal): Promise<ArrayBuffer> => {
    if (source) return source.read({ kind: "polyhedra", id: "" }, signal);
    const bytes = await fetchPiece!("polyhedra.json", signal);
    if (!bytes) throw new Error("nothing answered");
    return bytes;
  };
  const load = async (document: SceneDocument) => {
    const bytes = await inflated(await read(abort.signal));
    const reply = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (hasPieces(reply)) await loadPieces(reply, runtime, abort.signal);
    const polyhedra = decodePolyhedra(reply.polyhedra, sitesOf(document).length);
    store.setState((state) => {
      if (state.document !== document) return {};
      const { polyhedraBuilt: _built, ...rest } = state.document;
      return { document: { ...rest, polyhedra } };
    });
  };
  const ask = (document: SceneDocument): Promise<void> => {
    if (asked === document && loading) return loading;
    asked = document;
    loading = load(document).catch((error: unknown) => {
      if (asked === document) { asked = null; loading = null; }
      throw error;
    });
    return loading;
  };
  const check = () => {
    const { document, settings } = store.getState();
    if (!settings.showPolyhedra || document.polyhedraBuilt !== false || asked === document) return;
    ask(document).catch((error: unknown) => {
      if (abort.signal.aborted) return;
      const title = store.getState().title || document.title || "this scene";
      (runtime.boot.__CAVITAS_ERROR__ as ((e: unknown) => void) | undefined)?.(
        new Error(`the polyhedra of ${title} did not load from polyhedra.json (${(error as Error).message}); the scene is unchanged, and they are asked for again when shown`));
    });
  };
  loaders.set(runtime, () => {
    const { document } = store.getState();
    return document.polyhedraBuilt === false ? ask(document) : Promise.resolve();
  });
  check();
  const stop = store.subscribe(check);
  return () => { stop(); abort.abort(); loaders.delete(runtime); };
}

/**
 * The scene with its polyhedra whole, for a copy written from the page (a synchronized window): a copy never has
 * to ask (`spec/rendering/scene-document.md`, "Copies get them whole"). Resolves at once for a scene that deferred
 * none.
 */
export function polyhedraWhole(runtime: Runtime): Promise<void> {
  if (useScene.of(runtime).getState().document.polyhedraBuilt !== false) return Promise.resolve();
  const load = loaders.get(runtime);
  return load ? load() : Promise.reject(new Error("this scene's polyhedra were deferred and nothing here can ask for them"));
}

/** A reply gzipped by its sender and not undone by its carrier. */
async function inflated(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
