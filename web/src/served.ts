/**
 * The scene Python writes into the page as a JSON data block
 * (`<script type="application/json" id="cavitas-scene">`), read once into
 * `window.__CAVITAS_SCENE__` and removed; a split's panes likewise
 * (`id="cavitas-panes"`, each scene in a block of its own) into
 * `window.__CAVITAS_PANES__`. A script assigning the global would
 * keep its whole text alive in the engine after it ran, a hundred megabytes at
 * a million sites; a data block read and removed goes. A page that assigns the
 * global itself still works. The features the page runs come the same way (`id="cavitas-features"`).
 */
/** A data block's value, read once; the element is emptied as well as removed, as a detached one still held anywhere would keep its text. */
function readBlock(id: string): unknown {
  const served = document.getElementById(id);
  if (!served) return undefined;
  const text = served.textContent ?? "null";
  served.textContent = "";
  served.remove();
  return JSON.parse(text);
}

/** A split's scenes travel in a data block each, named from the panes' own block (`cavitas/studio/split.py`). */
function filled(value: unknown): unknown {
  const named = (value as { $block?: unknown } | null)?.$block;
  if (typeof named !== "string") return value;
  const found = readBlock(named);
  if (found === undefined) throw new Error(`cavitas: the split page names a scene block ${named} it does not carry`);
  return found;
}

export function readServed(): void {
  const globals = window as unknown as Record<string, unknown>;
  const scene = readBlock("cavitas-scene");
  if (scene !== undefined) globals.__CAVITAS_SCENE__ = scene;
  const features = readBlock("cavitas-features");
  if (features !== undefined) globals.__CAVITAS_PAGE_FEATURES__ = features;
  const panes = readBlock("cavitas-panes") as { panes?: { scene: unknown; selection?: { documents?: unknown[] } }[] } | undefined;
  if (panes === undefined) return;
  for (const pane of panes.panes ?? []) {
    pane.scene = filled(pane.scene);
    if (pane.selection?.documents) pane.selection.documents = pane.selection.documents.map(filled);
  }
  globals.__CAVITAS_PANES__ = panes;
}
