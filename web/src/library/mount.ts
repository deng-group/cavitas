import type { Handle, HandleEvents, Options, SceneDocument, ViewState } from "./types";
import { checkTiles } from "../feature/tile-names";
import type { FeatureEvent } from "../feature/types";
import { validateDocument } from "../core/validation";
import { SettingsSchema } from "../settings/schema";

/** Importing the public entry is inert; the renderer is loaded when mounted. */
export function mount(el: HTMLElement, scene: SceneDocument, options: Options = {}): Handle {
  return mountWithBoot(el, scene, options);
}

/** Package-owned page bootstrap; the public mount has no transport-specific arguments. */
export function mountWithBoot(el: HTMLElement, scene: SceneDocument, options: Options = {}, boot: Record<string, unknown> = {}): Handle {
  // Real hosts are measurable; structural test doubles do not own layout.
  if (typeof el.clientWidth === "number" && (el.clientWidth <= 0 || el.clientHeight <= 0))
    throw new Error(`cavitas: mount host has size ${el.clientWidth} × ${el.clientHeight}; give the host an explicit nonzero width and height before mounting.`);
  if (typeof el.clientWidth === "number" || scene.version !== undefined) validateDocument(scene);
  checkTiles(options.tiles);
  let live: Handle | undefined;
  let last: Readonly<ViewState> | undefined;
  let opening: { el: HTMLElement; scene: SceneDocument; options: Options; boot: Record<string, unknown> } | undefined = { el, scene, options, boot };
  let disposed = false;
  const abort = new AbortController();
  const events = new Map<string, Set<(e: unknown) => void>>();
  const emit = (type: string, event: unknown) => { for (const fn of events.get(type) ?? []) fn(event); };
  /** Each viewer event somebody listens to, taken from the live viewer: one nobody listens to costs it nothing. */
  const heard = new Map<string, () => void>();
  const hear = (type: keyof HandleEvents) => {
    if (!live || heard.has(type) || type === "ready" || type === "error") return;
    heard.set(type, live.on(type as FeatureEvent, (value) => emit(type, value)));
  };
  const queued: Partial<ViewState>[] = [];
  const initial: ViewState = {
    camera: { angles: [0, 0, 0], offset: [0, 0, 0], zoom: 1 }, frame: 0,
    settings: SettingsSchema.parse({ ...scene.style, ...options.settings }),
  };
  const ready = import("./engine").then(async ({ start }) => {
    abort.signal.throwIfAborted();
    const request = opening!;
    opening = undefined;
    live = await start(request.el, request.scene, request.options, abort.signal, emit, request.boot);
    if (disposed) { live.dispose(); abort.signal.throwIfAborted(); }
    for (const type of events.keys()) hear(type as keyof HandleEvents);
    for (const patch of queued) live.set(patch);
    await live.ready;
    abort.signal.throwIfAborted();
    emit("ready", undefined);
  }).catch((error) => { if (!disposed) emit("error", error); else { live?.dispose(); live = undefined; } throw error; });
  // Disconnection can precede the caller's await; the exposed promise still rejects.
  void ready.catch(() => {});
  return {
    layers: {
      async set(id, description) { await ready; abort.signal.throwIfAborted(); await live!.layers.set(id, description); },
      async update(id, patch) { await ready; abort.signal.throwIfAborted(); await live!.layers.update(id, patch); },
      async remove(id) { await ready; abort.signal.throwIfAborted(); await live!.layers.remove(id); },
    },
    features: {
      async add(feature) { await ready; abort.signal.throwIfAborted(); await live!.features.add(feature); },
      async remove(id) { await ready; abort.signal.throwIfAborted(); await live!.features.remove(id); },
    },
    ready,
    snapshot: () => last ?? live?.snapshot() ?? Object.freeze(structuredClone(initial)),
    set(patch) { if (disposed) return; if (live) live.set(patch); else queued.push(patch); },
    async seek(frame, signal) {
      signal?.throwIfAborted();
      await untilReady(ready, signal);
      abort.signal.throwIfAborted();
      signal?.throwIfAborted();
      return live!.seek(frame, signal);
    },
    on(type, fn) {
      if (disposed) return () => {};
      let listeners = events.get(type);
      if (!listeners) events.set(type, listeners = new Set());
      const own = (value: unknown) => (fn as (value: unknown) => void)(value);
      listeners.add(own);
      hear(type);
      return () => {
        if (!listeners.delete(own) || listeners.size) return;
        events.delete(type);
        heard.get(type)?.();
        heard.delete(type);
      };
    },
    automation: () => live?.automation(),
    dispose() {
      if (disposed) return;
      disposed = true;
      opening = undefined;
      abort.abort();
      if (live) last = live.snapshot();
      live?.dispose(); live = undefined;
      events.clear(); queued.length = 0;
    },
  };
}

/** Cancelling a seek must not wait for an unrelated mount or resource load. */
function untilReady(ready: Promise<void>, signal?: AbortSignal): Promise<void> {
  if (!signal) return ready;
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const stop = () => signal.removeEventListener("abort", aborted);
    const aborted = () => { stop(); reject(signal.reason); };
    signal.addEventListener("abort", aborted, { once: true });
    ready.then(() => { stop(); resolve(); }, (error) => { stop(); reject(error); });
  });
}
