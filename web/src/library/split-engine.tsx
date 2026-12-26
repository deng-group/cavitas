import { automationFor } from "../lib/automation";
import { createRoot } from "react-dom/client";
import { closeRoot } from "../lib/close-root";
import { setHtmlBoot } from "../state/html-boot";
import { createRuntime, disposeRuntime, holdRoot, RuntimeContext, windowRuntime, type Runtime } from "../state/runtime";
import { hasPieces, loadPieces } from "../document/pieces";
import type { PanesPage } from "../shell/protocol";
import type { Handle, Options, Source } from "./types";
import css from "./viewer.css?inline";
import { HOST_FONT, registerProperties } from "./styles";
import { layersFor } from "../state/layers";
import { addFeature, removeFeature } from "../feature/registry";

/** A frozen export owns its document's existing shell, with the library's source/lifecycle. */
export async function startSplit(
  el: HTMLElement, options: Options, signal: AbortSignal,
  emit: (type: string, event: unknown) => void, boot: Record<string, unknown>,
): Promise<Handle> {
  const page = boot.__CAVITAS_PANES__ as PanesPage;
  const sources = boot.__CAVITAS_SOURCES__ as Source[];
  for (const [index, pane] of page.panes.entries()) {
    const loader = createRuntime({ __CAVITAS_SOURCE__: sources[index] });
    try {
      for (const scene of [pane.scene, ...(pane.selection?.documents ?? [])]) {
        if (hasPieces(scene)) await loadPieces(scene, loader, signal);
      }
    } finally { disposeRuntime(loader); }
  }
  signal.throwIfAborted();
  setHtmlBoot({ ...boot, __CAVITAS_LIBRARY__: true, __CAVITAS_FEATURES__: options.features, __CAVITAS_TILES__: options.tiles, __CAVITAS_WORKER_FACTORY__: options.workerFactory,
    __CAVITAS_ERROR__: (error: unknown) => emit("error", error) });
  const runtime = windowRuntime();
  const shadow = el.shadowRoot ?? el.attachShadow({ mode: "open" });
  el.dataset.split = "";
  registerProperties(document, css);
  const style = document.createElement("style");
  style.textContent = css.replaceAll(":root", ":host").replaceAll("html:not", ":host:not") +
    ":host{display:block;position:relative;font-family:var(--font-sans);font-size:13px;line-height:1.5;letter-spacing:-.01em;-webkit-font-smoothing:antialiased} [data-cavitas-root]{position:absolute;inset:0;contain:layout style}" + HOST_FONT;
  const host = document.createElement("div");
  host.dataset.cavitasRoot = "";
  host.tabIndex = 0;
  shadow.append(style, host);
  holdRoot(runtime, host);
  const [{ Shell }, { startConversation }, { madePaneScenes, pageCanvas }, { useShell }, { usePlayback }, { useScene }, { currentViewerHandle }] = await Promise.all([
    import("../shell/Shell"), import("../shell/conversation"), import("../shell/PaneRoot"),
    import("../shell/store"), import("../state/playback"), import("../state/store"), import("../viewer/handle"),
  ]);
  startConversation();
  const react = createRoot(host);
  react.render(<RuntimeContext.Provider value={runtime}><Shell /></RuntimeContext.Provider>);
  let disposed = false;
  let tick = 0;
  const ready = new Promise<void>((resolve, reject) => {
    const check = () => {
      if (signal.aborted) return reject(signal.reason);
      if (useShell.getState().revealed && madePaneScenes().filter(Boolean).length) resolve();
      else tick = requestAnimationFrame(check);
    };
    check();
  });
  const playback = usePlayback.of(runtime);
  const stop = playback.subscribe((now, before) => { if (now.index !== before.index) emit("frame", now.index); });
  const scenes = async () => { await ready; return madePaneScenes().filter(Boolean) as Runtime[]; };
  return {
    features: {
      async add(feature) { for (const scene of await scenes()) await addFeature(scene, feature); },
      async remove(id) { for (const scene of await scenes()) await removeFeature(scene, id); },
    },
    layers: {
      async set(id, description) { await ready; const pane = madePaneScenes().find(Boolean); if (!pane) throw Error("layers: expected a mounted pane"); await layersFor(pane).set(id, description); },
      async update(id, patch) { await ready; const pane = madePaneScenes().find(Boolean); if (!pane) throw Error("layers: expected a mounted pane"); await layersFor(pane).update(id, patch); },
      async remove(id) { await ready; const pane = madePaneScenes().find(Boolean); if (!pane) throw Error("layers: expected a mounted pane"); await layersFor(pane).remove(id); },
    },
    ready,
    snapshot: () => {
      const pane = madePaneScenes().find(Boolean) ?? runtime;
      return structuredClone({ camera: currentViewerHandle(pane)?.camera() ?? { angles: [0, 0, 0], offset: [0, 0, 0], zoom: 1 },
        frame: playback.getState().index, settings: useScene.of(pane).getState().settings });
    },
    set: (patch) => { if (patch.frame !== undefined) playback.getState().setIndex(patch.frame); },
    async seek(frame, caller) {
      signal.throwIfAborted(); caller?.throwIfAborted();
      const { playhead } = await import("../sync/playhead");
      playhead.step(frame);
    },
    on: () => () => {},
    automation: () => ({ get panes() { return madePaneScenes().map((pane) => (pane ? automationFor(pane) : null)); } }),
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(tick); stop(); closeRoot(react);
      for (const pane of madePaneScenes()) if (pane) disposeRuntime(pane);
      disposeRuntime(runtime); pageCanvas()?.dispose(); host.remove(); style.remove();
    },
  };
}
