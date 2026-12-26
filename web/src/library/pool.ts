import { drawInto, sharedCanvasFor, type SharedCanvas } from "../viewer/gl/shared";
import { inSameOriginFrame } from "../viewer/gl/frames";
import { subscribeViewerHandle } from "../viewer/handle";
import type { Runtime } from "../state/runtime";

interface Entry { canvas: SharedCanvas; host: HTMLElement; sizes: Map<Runtime, { width: number; height: number }> }
const pools = new WeakMap<Document, Entry>();
/** The documents whose own canvas is taken. */
const owned = new WeakSet<Document>();

/**
 * Give a mount its canvas, and return the way to leave it. A document's first mount draws on a canvas of its own; those
 * made while it lives share one other, so a document holds two contexts at most. A frame of a page of its own origin
 * makes none: all its mounts share the page's (`viewer/gl/frames.ts`).
 */
export function joinPool(runtime: Runtime, host: HTMLElement): () => void {
  const doc = host.ownerDocument;
  return owned.has(doc) || inSameOriginFrame() ? sharePool(runtime, host, doc) : ownCanvas(runtime, host, doc);
}

function ownCanvas(runtime: Runtime, host: HTMLElement, doc: Document): () => void {
  owned.add(doc);
  let stopHook: (() => void) | undefined;
  // A shared canvas says when a mount's picture is presented (`PaneSource.present`); a canvas of its own shows it once the draw returns.
  const presented = () => host.dispatchEvent(new Event("cavitas-presented"));
  const stopHandle = subscribeViewerHandle((handle) => {
    stopHook?.();
    stopHook = handle?.viewer.beforeDraw(() => queueMicrotask(presented));
  }, runtime);
  return () => {
    stopHandle();
    stopHook?.();
    owned.delete(doc);
  };
}

function sharePool(runtime: Runtime, host: HTMLElement, doc: Document): () => void {
  let pool = pools.get(doc);
  if (!pool) {
    const surface = doc.createElement("div");
    surface.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
    doc.body.append(surface);
    pool = { canvas: sharedCanvasFor(surface, true), host: surface, sizes: new Map() };
    pools.set(doc, pool);
  }
  const entry = pool;
  drawInto(runtime, entry.canvas);
  const fit = () => {
    entry.sizes.set(runtime, { width: Math.max(1, host.clientWidth), height: Math.max(1, host.clientHeight) });
    const sizes = [...entry.sizes.values()];
    entry.canvas.resize(Math.max(...sizes.map((s) => s.width)), Math.max(...sizes.map((s) => s.height)));
    for (const [key, size] of entry.sizes) entry.canvas.place(key, { x: 0, y: 0, ...size });
  };
  fit();
  const observer = new ResizeObserver(fit);
  observer.observe(host);
  return () => {
    observer.disconnect();
    entry.canvas.forget(runtime);
    entry.sizes.delete(runtime);
    if (!entry.sizes.size) { entry.canvas.dispose(); entry.host.remove(); pools.delete(doc); }
  };
}
