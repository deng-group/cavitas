import { htmlValues } from "./html-boot";
/**
 * One scene's state, so that one document can hold several.
 *
 * A `Runtime` is the identity every per-scene store and module slot is filed
 * under: the lone viewer's scene, a split pane's, or the split page's own
 * playhead scene. Each store keeps a `WeakMap` from runtime to its state
 * (`paneStore`), so this module knows nothing of what is kept.
 *
 * A component finds its runtime through `RuntimeContext`. Code outside React
 * is handed one, and while a document still holds exactly one scene it may ask
 * for `onlyRuntime()`, which refuses by name once a second has been made: a
 * module reading "the" scene of a document with several would read the wrong
 * one without saying so.
 */
import { createContext, useContext } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand";

export interface Runtime {
  /** What this scene was opened with: the page's globals for a lone viewer, a pane's own for a pane. */
  readonly boot: Readonly<Record<string, unknown>>;
}

const made = new Set<Runtime>();
const genuine = new WeakSet<object>();

export function createRuntime(boot: Readonly<Record<string, unknown>>): Runtime {
  const runtime: Runtime = { boot };
  made.add(runtime);
  genuine.add(runtime);
  return runtime;
}

/**
 * Refuse anything that is not a runtime `createRuntime` made.
 *
 * A function taking a runtime last, handed on as a callback, is called with
 * whatever the caller passes: `onClick={togglePlay}` hands it the click. Filed
 * under that, every store would quietly be a new one, so it is refused here.
 */
function checked(runtime: Runtime): Runtime {
  if (!genuine.has(runtime)) {
    throw new TypeError(`cavitas: expected a scene runtime, got ${Object.prototype.toString.call(runtime)}`);
  }
  return runtime;
}

let fromWindow: Runtime | null = null;

/**
 * The scene this document opened with: a lone viewer's, or a split page's own
 * playhead scene. Its boot record is the page's globals, and it is made once.
 */
export function windowRuntime(): Runtime {
  fromWindow ??= createRuntime(htmlValues());
  return fromWindow;
}

/** The document's one runtime, the page's own unless another is the only one. */
export function onlyRuntime(): Runtime {
  if (made.size === 0) return windowRuntime();
  if (made.size > 1) {
    throw new Error(
      "cavitas: a module asked for the document's one scene while it holds several; pass the pane's runtime",
    );
  }
  return [...made][0];
}

export const RuntimeContext = createContext<Runtime | null>(null);

/** The runtime of the component asking: its provider's, or the document's one. */
export function useRuntime(): Runtime {
  return useContext(RuntimeContext) ?? onlyRuntime();
}

export interface PaneStore<T> {
  (): T;
  <U>(selector: (state: T) => U): U;
  /** This runtime's store. */
  of(runtime: Runtime): StoreApi<T>;
  getState(): T;
  setState: StoreApi<T>["setState"];
  subscribe: StoreApi<T>["subscribe"];
}

/**
 * A store with one instance per runtime, called as a zustand hook is.
 *
 * In a component it reads the component's runtime; `getState`, `setState` and
 * `subscribe` read the document's one (`onlyRuntime`), and `of` any given one.
 */
export function paneStore<T>(create: (runtime: Runtime) => StoreApi<T>): PaneStore<T> {
  const stores = new WeakMap<Runtime, StoreApi<T>>();
  const of = (runtime: Runtime): StoreApi<T> => {
    let store = stores.get(checked(runtime));
    if (!store) {
      store = create(runtime);
      stores.set(runtime, store);
      releaseWith(runtime, () => { stores.delete(runtime); });
    }
    return store;
  };
  const identity = (state: T): unknown => state;
  function hook(selector?: (state: T) => unknown): unknown {
    return useStore(of(useRuntime()), selector ?? identity);
  }
  return Object.assign(hook as PaneStore<T>, {
    of,
    getState: () => of(onlyRuntime()).getState(),
    setState: ((...args: Parameters<StoreApi<T>["setState"]>) => of(onlyRuntime()).setState(...args)) as StoreApi<T>["setState"],
    subscribe: ((listener: Parameters<StoreApi<T>["subscribe"]>[0]) => of(onlyRuntime()).subscribe(listener)) as StoreApi<T>["subscribe"],
  });
}

/** A value kept once per runtime, made the first time it is asked for. */
export function paneSlot<T>(make: (runtime: Runtime) => T): (runtime?: Runtime) => T {
  const values = new WeakMap<Runtime, T>();
  return (runtime = onlyRuntime()) => {
    if (!values.has(checked(runtime))) {
      values.set(runtime, make(runtime));
      releaseWith(runtime, () => { values.delete(runtime); });
    }
    return values.get(runtime)!;
  };
}

/** One of the page globals a scene opens with, read off this runtime's own boot record. */
export function bootValue<T>(runtime: Runtime, key: string): T | undefined {
  return checked(runtime).boot[key] as T | undefined;
}

const roots = new WeakMap<Runtime, HTMLElement>();

/** Say which element a pane's scene is drawn inside; a lone viewer's is the document's own. */
export function holdRoot(runtime: Runtime, element: HTMLElement): void {
  roots.set(checked(runtime), element);
}

/** The element this scene's chrome is styled on: its pane, or the document for a lone viewer. */
export function rootElement(runtime: Runtime = onlyRuntime()): HTMLElement {
  return roots.get(checked(runtime)) ?? document.documentElement;
}

/** How wide this scene's picture is: its pane's width, or the window's for a lone viewer. */
export function viewWidth(runtime: Runtime = onlyRuntime()): number {
  return roots.get(checked(runtime))?.clientWidth ?? window.innerWidth;
}

/** How tall this scene's picture is: its pane's height, or the window's for a lone viewer. */
export function viewHeight(runtime: Runtime = onlyRuntime()): number {
  return roots.get(checked(runtime))?.clientHeight ?? window.innerHeight;
}

/** The pane an element stands in, or the document for a lone viewer's. */
export function rootOf(node: Element): HTMLElement {
  return node.closest<HTMLElement>("[data-pane], [data-cavitas-root]") ?? document.documentElement;
}

/** Where this scene's popovers are drawn: inside its pane, so they wear its palette; the body for a lone viewer. */
export function portalHost(runtime: Runtime = onlyRuntime()): HTMLElement {
  return roots.get(checked(runtime)) ?? document.body;
}

/** Lifecycle work owned by a mount, also used by internal subscriptions. */
const cleanups = new WeakMap<Runtime, Set<() => void>>();
const releases = new WeakMap<Runtime, Set<() => void>>();
function releaseWith(runtime: Runtime, release: () => void): void {
  let jobs = releases.get(runtime);
  if (!jobs) releases.set(runtime, jobs = new Set());
  jobs.add(release);
}
export function onDispose(runtime: Runtime, stop: () => void): () => void {
  let jobs = cleanups.get(runtime);
  if (!jobs) cleanups.set(runtime, jobs = new Set());
  jobs.add(stop);
  return () => { jobs.delete(stop); stop(); };
}
export function disposeRuntime(runtime: Runtime): void {
  for (const stop of cleanups.get(runtime) ?? []) stop();
  cleanups.delete(runtime);
  // A React parent can dispose before its children's unmount callbacks read
  // their stores. Release references after that synchronous unmount finishes.
  queueMicrotask(() => {
    for (const release of releases.get(runtime) ?? []) release();
    releases.delete(runtime);
    (runtime as { boot: Readonly<Record<string, unknown>> }).boot = {};
  });
  roots.delete(runtime);
  made.delete(runtime);
}
export function libraryRuntime(runtime: Runtime): boolean {
  return Boolean(bootValue(runtime, "__CAVITAS_LIBRARY__"));
}
