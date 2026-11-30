import { automationFor } from "../lib/automation";
import { createRoot } from "react-dom/client";
import { App } from "../App";
import { createRuntime, disposeRuntime, holdRoot, RuntimeContext } from "../state/runtime";
import { useScene } from "../state/store";
import { sceneFrames, usePlayback, watchScene } from "../state/playback";
import { useCamera } from "../state/camera";
import { usePicked } from "../state/picked";
import { watchFramePoses } from "../state/frame-poses";
import { watchLazyPolyhedra } from "../state/lazy-polyhedra";
import { currentViewerHandle } from "../viewer/handle";
import { themed, THEMES, type ThemeName } from "../state/themes";
import { hasPieces, loadPieces } from "../document/pieces";
import { playheadOf } from "../sync/playhead";
import { Boundary } from "./Boundary";
import { joinPool } from "./pool";
import type { Handle, Options, SceneDocument, ViewState } from "./types";
import { applyShadowStyles } from "./styles";
import { layersFor } from "../state/layers";
import { installLinkGroup } from "../link/group-member";
import { watchCover } from "../viewer/cover";
import css from "./viewer.css?inline";

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

export async function start(
  el: HTMLElement, scene: SceneDocument, options: Options, signal: AbortSignal,
  emit: (type: string, event: unknown) => void,
  boot: Record<string, unknown> = {},
): Promise<Handle> {
  if (boot.__CAVITAS_PANES__) {
    const { startSplit } = await import("./split-engine");
    return startSplit(el, options, signal, emit, boot);
  }
  const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
  const unstyle = applyShadowStyles(root, css.replaceAll(":root", ":host") + "\n:host{display:block;position:relative;contain:style;font-family:var(--font-sans);font-size:13px;line-height:1.5;letter-spacing:-.01em;font-feature-settings:'calt' on,'liga' on;-webkit-font-smoothing:antialiased;caret-color:var(--color-ink)} [data-cavitas-root]{position:relative;width:100%;height:100%;isolation:isolate}");
  const host = el.ownerDocument.createElement("div");
  host.dataset.cavitasRoot = "";
  host.tabIndex = 0;
  const surface = el.ownerDocument.createElement("div");
  surface.style.cssText = "position:relative;width:100%;height:100%;contain:layout";
  host.append(surface);
  root.append(host);
  const focus = (event: PointerEvent) => {
    const target = event.composedPath()[0] as Element | undefined;
    if (target?.closest("input, textarea, select, button, a, [contenteditable]")) return;
    host.focus({ preventScroll: true });
  };
  host.addEventListener("pointerdown", focus, true);
  const runtime = createRuntime({ ...boot, __CAVITAS_SCENE__: scene, __CAVITAS_LIBRARY__: true,
    __CAVITAS_ERROR__: (error: unknown) => emit("error", error), __CAVITAS_SOURCE__: options.source, __CAVITAS_WORKER_FACTORY__: options.workerFactory });
  holdRoot(runtime, host);
  let leavePool: (() => void) | undefined;
  let react: ReturnType<typeof createRoot> | undefined;
  const stops: (() => void)[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    react?.unmount();
    for (const stop of stops.splice(0)) stop();
    disposeRuntime(runtime);
    leavePool?.();
    host.removeEventListener("pointerdown", focus, true);
    host.remove(); unstyle();
  };
  try {
    const members = (boot.__CAVITAS_SELECTION__ as { documents?: SceneDocument[] } | undefined)?.documents ?? [];
    for (const document of new Set([scene, ...members])) {
      if (hasPieces(document)) await loadPieces(document, runtime, signal);
    }
    signal.throwIfAborted();
    const state = useScene.of(runtime);
    const layers = layersFor(runtime);
    await layers.ready;
    if (options.theme) {
      if (!(options.theme in THEMES)) throw new Error(`cavitas: unknown theme ${options.theme}`);
      state.getState().patch(themed(options.theme as ThemeName));
    }
    if (options.settings) state.getState().patch(options.settings);
    leavePool = joinPool(runtime, host);
    stops.push(watchScene(runtime), watchFramePoses(runtime), watchLazyPolyhedra(runtime));
    installLinkGroup(runtime);
    watchCover(runtime);
    const playback = usePlayback.of(runtime);
    stops.push(playback.subscribe((now, before) => { if (now.index !== before.index) emit("frame", now.index); }));
    stops.push(usePicked.of(runtime).subscribe((now, before) => { if (now.atoms !== before.atoms) emit("selection", now.atoms); }));
    let refuseReady: (error: Error) => void = () => {};
    const ready = new Promise<void>((resolve, reject) => {
      refuseReady = reject;
      const abort = () => { reject(signal.reason); };
      signal.addEventListener("abort", abort, { once: true });
      let stop = () => {};
      const check = () => {
        if (!useCamera.of(runtime).getState().ready) return;
        stop(); signal.removeEventListener("abort", abort); resolve();
      };
      host.addEventListener("cavitas-presented", check);
      stop = () => host.removeEventListener("cavitas-presented", check);
      stops.push(stop, () => signal.removeEventListener("abort", abort));
    });
    react = createRoot(surface);
    react.render(<RuntimeContext.Provider value={runtime}><Boundary onError={(error) => { emit("error", error); refuseReady(error); }}><App /></Boundary></RuntimeContext.Provider>);
    return {
      layers,
      ready,
      snapshot: () => freeze(structuredClone({ camera: currentViewerHandle(runtime)?.camera() ?? useCamera.of(runtime).getState().frame,
        frame: playback.getState().index, settings: state.getState().settings,
        ...(layers.entries.size ? { layers: layers.snapshot() } : {}) })),
      set(patch: Partial<ViewState>) {
        if (disposed) return;
        if (patch.settings) state.getState().patch(patch.settings);
        if (patch.layers) void layers.replace(patch.layers).catch(error => emit("error", error));
        if (patch.camera) currentViewerHandle(runtime)?.setCamera(patch.camera);
        if (patch.frame !== undefined) playheadOf(runtime).step(patch.frame);
      },
      async seek(frame, callerSignal) {
        if (!Number.isInteger(frame) || frame < 0 || frame >= (sceneFrames(runtime)?.count ?? 1)) throw new RangeError(`cavitas: frame ${frame} is outside this scene`);
        signal.throwIfAborted(); callerSignal?.throwIfAborted();
        playheadOf(runtime).step(frame);
        await new Promise<void>((resolve, reject) => {
          let tick = 0;
          const cleanup = () => { cancelAnimationFrame(tick); signal.removeEventListener("abort", abort); callerSignal?.removeEventListener("abort", abort); };
          const abort = () => { cleanup(); reject(callerSignal?.aborted ? callerSignal.reason : signal.reason); };
          const check = () => {
            if (disposed || signal.aborted || callerSignal?.aborted) return abort();
            const stream = sceneFrames(runtime)?.stream;
            if ((!stream || stream.exact(frame)) && !playback.getState().preview) { cleanup(); resolve(); }
            else tick = requestAnimationFrame(check);
          };
          signal.addEventListener("abort", abort, { once: true }); callerSignal?.addEventListener("abort", abort, { once: true });
          tick = requestAnimationFrame(check);
        });
      },
      on() { return () => {}; },
      automation: () => automationFor(runtime),
      dispose,
    };
  } catch (error) { dispose(); throw error; }
}
