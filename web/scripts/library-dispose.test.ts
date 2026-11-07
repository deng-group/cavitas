import { describe, it, expect, vi } from "vitest";
import { createRuntime, disposeRuntime, onDispose } from "../src/state/runtime";
import { composerFor } from "../src/state/stream-composer";
import { mount } from "../src/library/mount";
import type { SceneDocument } from "../src/types";

const lifecycle = vi.hoisted(() => ({ starts: 0, waiting: null as Promise<void> | null, stop: vi.fn(), remove: vi.fn() }));
vi.mock("../src/library/engine", () => ({
  start: async (el: HTMLElement) => {
    lifecycle.starts++;
    const listener = () => {};
    el.addEventListener("keydown", listener);
    return {
      ready: lifecycle.waiting ?? Promise.resolve(),
      snapshot: () => ({}), set() {}, seek: async () => {}, on: () => () => {},
      dispose() { el.removeEventListener("keydown", listener); lifecycle.stop(); },
    };
  },
}));

describe("mount lifecycle", () => {
  it("removes listeners once and stops delivering events after disposal", async () => {
    const el = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLElement;
    const handle = mount(el, { style: {} } as SceneDocument);
    const event = vi.fn(); const stop = handle.on("ready", event);
    await handle.ready;
    expect(event).toHaveBeenCalledTimes(1); stop();
    expect(el.addEventListener).toHaveBeenCalledTimes(1);
    handle.dispose(); handle.dispose();
    expect(el.removeEventListener).toHaveBeenCalledTimes(1);
    expect(lifecycle.stop).toHaveBeenCalledTimes(1);
  });
  it("cancels before starting when disposed immediately", async () => {
    const before = lifecycle.starts;
    const handle = mount({} as HTMLElement, { style: {} } as SceneDocument);
    handle.dispose();
    await expect(handle.ready).rejects.toThrow();
    expect(lifecycle.starts).toBe(before);
  });
  it("cancels a seek even while mount readiness is pending", async () => {
    lifecycle.waiting = new Promise(() => {});
    const el = { addEventListener: vi.fn(), removeEventListener: vi.fn() } as unknown as HTMLElement;
    const handle = mount(el, { style: {} } as SceneDocument);
    const controller = new AbortController();
    const sought = handle.seek(0, controller.signal);
    controller.abort(new Error("seek cancelled"));
    await expect(Promise.race([sought, new Promise((_, reject) => setTimeout(() => reject(new Error("seek stayed pending")), 100))])).rejects.toThrow("seek cancelled");
    handle.dispose();
    lifecycle.waiting = null;
  });
  it("uses the supplied worker and terminates it on runtime disposal", () => {
    const worker = { postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null };
    const factory = vi.fn(() => worker as unknown as Worker);
    const runtime = createRuntime({ __CAVITAS_WORKER_FACTORY__: factory });
    const composer = composerFor({ reference: Float32Array.of(0, 0, 0), tileOf: Int32Array.of(0),
      groupSites: Int32Array.of(0), groupStarts: Int32Array.of(0, 1), tiles: 1, span: 1, block: 1, levels: 1, shiftScale: 1 }, 1, () => {}, true, runtime);
    onDispose(runtime, () => composer.stop());
    expect(factory).toHaveBeenCalledTimes(1);
    disposeRuntime(runtime); disposeRuntime(runtime);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});
