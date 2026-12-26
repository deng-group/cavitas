import type { WorkspaceEngine } from "./engine";
import type { WorkspaceHandle, WorkspaceHost, WorkspaceOptions } from "./types";
import { checkTiles } from "../feature/tile-names";
import { EMPTY } from "./model";

/**
 * Mount the Workspace in `el`: tabs, groups in columns and rows, the split card's distribution and links
 * (`spec/desktop/workspace.md`). Importing it is inert, as `mount` is; the engine is loaded when mounted.
 *
 * A document holds one Workspace, mounted once: its panes share the document's split engine.
 */
export function mountWorkspace(el: HTMLElement, host: WorkspaceHost, options: WorkspaceOptions = {}): WorkspaceHandle {
  if (typeof el.clientWidth === "number" && (el.clientWidth <= 0 || el.clientHeight <= 0))
    throw new Error(`cavitas: workspace host has size ${el.clientWidth} × ${el.clientHeight}; give the host an explicit nonzero width and height before mounting.`);
  checkTiles(options.tiles);
  const abort = new AbortController();
  const events = new Map<string, Set<(event: unknown) => void>>();
  const emit = (type: string, event: unknown) => { for (const fn of events.get(type) ?? []) fn(event); };
  let engine: WorkspaceEngine | undefined;
  let disposed = false;
  const ready = import("./engine").then(({ startWorkspace }) => {
    abort.signal.throwIfAborted();
    engine = startWorkspace(el, host, options, abort.signal, emit);
    if (insetLeft !== undefined) engine.inset(insetLeft);
    if (insetRight !== undefined) engine.insetEnd(insetRight);
  }).catch((error) => { if (!disposed) emit("error", error); throw error; });
  void ready.catch(() => {});
  /** A strip inset asked for before the engine stood, given to it when it does. */
  let insetLeft: number | undefined;
  let insetRight: number | undefined;
  const live = (): WorkspaceEngine => {
    if (!engine) throw new Error("cavitas: the Workspace is not ready yet; await handle.ready");
    return engine;
  };
  return {
    ready,
    features: {
      add: async (feature) => { await ready; await live().features.add(feature); },
      remove: async (id) => { await ready; await live().features.remove(id); },
    },
    open: async (path, at) => { await ready; return live().open(path, at); },
    drop: async (paths, point) => { await ready; return live().drop(paths, point); },
    close: (pane) => live().close(pane),
    focus: (pane) => live().focus(pane),
    split: (pane, direction) => live().split(pane, direction),
    breakSplit: (pane) => live().breakSplit(pane),
    newWindow: (pane) => live().newWindow(pane),
    duplicate: async (pane) => { await ready; return live().duplicate(pane); },
    reopenClosed: async () => { await ready; return live().reopenClosed(); },
    newTab: (show) => live().newTab(show),
    set: (patch) => live().set(patch),
    state: () => engine?.state() ?? { groups: [], layout: null, strip: [], showing: null, tabs: [], distribution: options.distribution ?? "leading",
      link: { rotation: true, pan: true, zoom: true, playhead: true, ...options.link }, focused: null, newTab: false },
    pane: (pane) => live().pane(pane),
    rect: (pane) => engine?.rect(pane) ?? null,
    inset: (left) => { insetLeft = left; engine?.inset(left); },
    insetEnd: (right) => { insetRight = right; engine?.insetEnd(right); },
    replaceScene: (pane, scene) => engine?.replaceScene(pane, scene),
    model: () => engine?.model() ?? structuredClone(EMPTY),
    adopt: (next) => live().adopt(next),
    command: (pane, method, params) => engine
      ? engine.command(pane, method, params)
      : { error: "the Workspace is not ready yet", fix: "await handle.ready" },
    on(type, fn) {
      if (disposed) return () => {};
      let listeners = events.get(type);
      if (!listeners) events.set(type, listeners = new Set());
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abort.abort();
      engine?.dispose();
      engine = undefined;
      events.clear();
    },
  };
}
