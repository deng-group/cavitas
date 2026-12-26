import { automationFor } from "../lib/automation";
import { createRoot } from "react-dom/client";
import { closeRoot } from "../lib/close-root";
import { App } from "../App";
import { createRuntime, disposeRuntime, holdRoot, RuntimeContext, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { sceneFrames, usePlayback, watchScene } from "../state/playback";
import { frameCount, frameIndex } from "../state/frame-list";
import { useSelection } from "../state/selection";
import { changingRun } from "../state/changing-run";
import { eventsOf } from "../feature/events";
import { addFeature, removeFeature, startFeatures } from "../feature/registry";
import type { FeatureEvent } from "../feature/types";
import { validateDocument } from "../core/validation";
import { useCamera } from "../state/camera";
import { watchFramePoses } from "../state/frame-poses";
import { watchLazyPolyhedra } from "../state/lazy-polyhedra";
import { currentViewerHandle } from "../viewer/handle";
import { themed, THEMES, type ThemeName } from "../state/themes";
import { hasPieces, loadPieces } from "../document/pieces";
import { playheadOf } from "../sync/playhead";
import { Boundary } from "./Boundary";
import { joinPool } from "./pool";
import type { Handle, MountedRun, Options, SceneDocument, ViewState } from "./types";
import { applyShadowStyles, HOST_FONT } from "./styles";
import { contributedNamed, savedSettings, writeContributed } from "../feature/settings";
import { layersFor, savedLayers } from "../state/layers";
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

/** The boot values of a run of scenes: each is checked and its pages fetched before it is drawn, and all say they are one run. */
function runBoot(scene: SceneDocument, run: MountedRun, runtime: () => Runtime, signal: AbortSignal): Record<string, unknown> {
  const read = async (frame: number, options?: { cellDamping: number }) => {
    const document = await run.scene(frame, options);
    validateDocument(document);
    if (hasPieces(document)) await loadPieces(document, runtime(), signal);
    return document;
  };
  const { selection, member } = changingRun(scene, { count: run.frames, scene: read },
    (frame, index) => ({ ...frame, selectionIndex: index, selectionRun: scene.selectionRun ?? "run" }));
  return { __CAVITAS_SELECTION__: selection, __CAVITAS_MEMBER__: member };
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
  const unstyle = applyShadowStyles(root, css.replaceAll(":root", ":host") + "\n:host{display:block;position:relative;contain:style;font-family:var(--font-sans);font-size:13px;line-height:1.5;letter-spacing:-.01em;font-feature-settings:'calt' on,'liga' on;-webkit-font-smoothing:antialiased;caret-color:var(--color-ink)} [data-cavitas-root]{position:relative;width:100%;height:100%;isolation:isolate}" + HOST_FONT);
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
  const runtime: Runtime = createRuntime({ ...boot, ...(options.run ? runBoot(scene, options.run, () => runtime, signal) : {}),
    __CAVITAS_FEATURES__: options.features, __CAVITAS_TILES__: options.tiles, __CAVITAS_COMPUTE__: options.compute,
    __CAVITAS_SCENE__: scene, __CAVITAS_LIBRARY__: true,
    __CAVITAS_ERROR__: (error: unknown) => emit("error", error), __CAVITAS_SOURCE__: options.source, __CAVITAS_WORKER_FACTORY__: options.workerFactory });
  holdRoot(runtime, host);
  let leavePool: (() => void) | undefined;
  let react: ReturnType<typeof createRoot> | undefined;
  const stops: (() => void)[] = [];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (react) closeRoot(react);
    for (const stop of stops.splice(0)) stop();
    disposeRuntime(runtime);
    leavePool?.();
    host.removeEventListener("pointerdown", focus, true);
    host.remove(); unstyle();
  };
  try {
    const members = (boot.__CAVITAS_SELECTION__ as { documents?: SceneDocument[] } | undefined)?.documents ?? [];
    for (const document of new Set([scene, ...members])) {
      // A member the host hands over when it is reached is not here yet.
      if (document && hasPieces(document)) await loadPieces(document, runtime, signal);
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
    // The frames of a run are stepped by its rail and its transport; the list of them opens when it is asked for.
    if (options.run) useSelection.of(runtime).getState().setOpen(false);
    startFeatures(runtime);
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
        frame: frameIndex(runtime), settings: state.getState().settings,
        ...(layers.entries.size ? { layers: savedLayers(runtime) } : {}), ...(Object.keys(savedSettings(runtime)).length ? { featureSettings: savedSettings(runtime) } : {}) })),
      set(patch: Partial<ViewState>) {
        if (disposed) return;
        if (patch.settings) state.getState().patch(patch.settings);
        if (patch.layers) void layers.replace(patch.layers).catch(error => emit("error", error));
        for (const [namespace, values] of Object.entries(patch.featureSettings ?? {})) for (const [name, value] of Object.entries(values)) {
          const refused = writeContributed(runtime, contributedNamed(runtime, `${namespace}.${name}`)?.key ?? `${namespace}.${name}`, value);
          if (refused) emit("error", new Error(`cavitas: ${namespace}.${name} takes ${refused}, not ${JSON.stringify(value)}`));
        }
        if (patch.camera) currentViewerHandle(runtime)?.setCamera(patch.camera);
        if (patch.frame !== undefined) playheadOf(runtime).step(patch.frame);
      },
      async seek(frame, callerSignal) {
        if (!Number.isInteger(frame) || frame < 0 || frame >= Math.max(1, frameCount(runtime))) throw new RangeError(`cavitas: frame ${frame} is outside this scene`);
        signal.throwIfAborted(); callerSignal?.throwIfAborted();
        playheadOf(runtime).step(frame);
        await new Promise<void>((resolve, reject) => {
          let tick = 0;
          const cleanup = () => { cancelAnimationFrame(tick); signal.removeEventListener("abort", abort); callerSignal?.removeEventListener("abort", abort); };
          const abort = () => { cleanup(); reject(callerSignal?.aborted ? callerSignal.reason : signal.reason); };
          const check = () => {
            if (disposed || signal.aborted || callerSignal?.aborted) return abort();
            const stream = sceneFrames(runtime)?.stream;
            const { loading, failed } = useSelection.of(runtime).getState();
            if (options.run && failed[frame]) { cleanup(); reject(new Error(`cavitas: frame ${frame}: ${failed[frame]}`)); }
            else if (loading === null && (!stream || stream.exact(frame)) && !playback.getState().preview) { cleanup(); resolve(); }
            else tick = requestAnimationFrame(check);
          };
          signal.addEventListener("abort", abort, { once: true }); callerSignal?.addEventListener("abort", abort, { once: true });
          tick = requestAnimationFrame(check);
        });
      },
      features: { add: (feature) => addFeature(runtime, feature), remove: (id) => removeFeature(runtime, id) },
      on: (type, fn) => (type === "ready" || type === "error" ? () => {} : eventsOf(runtime).on(type as FeatureEvent, fn as never)),
      automation: () => automationFor(runtime),
      dispose,
    };
  } catch (error) { dispose(); throw error; }
}
