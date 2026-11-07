import { drawInto, sharedCanvasFor, type SharedCanvas } from "../viewer/gl/shared";
import type { Runtime } from "../state/runtime";

interface Entry { canvas: SharedCanvas; host: HTMLElement; sizes: Map<Runtime, { width: number; height: number }> }
const pools = new WeakMap<Document, Entry>();

/** One context per document; independent presentation canvases keep embedding and stacking local. */
export function joinPool(runtime: Runtime, host: HTMLElement): () => void {
  const doc = host.ownerDocument;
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
