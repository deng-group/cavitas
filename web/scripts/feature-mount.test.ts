import { describe, expect, it, vi } from "vitest";
import { mount } from "../src/library/mount";
import { adaptiveChrome, hostedChrome } from "../src/lib/color";
import type { SceneDocument } from "../src/types";

const live = vi.hoisted(() => ({ heard: new Map<string, (value: unknown) => void>(), add: vi.fn(async () => {}) }));
vi.mock("../src/library/engine", () => ({
  start: async () => ({
    ready: Promise.resolve(), layers: {}, features: { add: live.add, remove: async () => {} }, snapshot: () => ({}), set() {}, seek: async () => {}, dispose() {},
    on: (type: string, fn: (value: unknown) => void) => { live.heard.set(type, fn); return () => live.heard.delete(type); },
  }),
}));
const element = () => ({ addEventListener() {}, removeEventListener() {} }) as unknown as HTMLElement;
const document = { style: {} } as SceneDocument;

describe("a mounted viewer's events", () => {
  it("are taken from the viewer while somebody listens, whether they asked before it was ready or after", async () => {
    const handle = mount(element(), document), early = vi.fn(), late = vi.fn();
    const stopEarly = handle.on("click", early);
    await handle.ready;
    expect([...live.heard.keys()]).toEqual(["click"]);
    const stopLate = handle.on("click", late), stopHover = handle.on("hover", late);
    live.heard.get("click")!(null);
    expect([early.mock.calls.length, late.mock.calls.length]).toEqual([1, 1]);
    stopEarly(); stopHover();
    expect([...live.heard.keys()]).toEqual(["click"]);
    stopLate();
    expect(live.heard.size).toBe(0);
    handle.dispose();
  });

  it("are heard twice by a listener added twice, and features wait for the viewer", async () => {
    const handle = mount(element(), document), same = vi.fn();
    const stop = handle.on("time", same);
    handle.on("time", same);
    const added = handle.features.add({ id: "org.example.one", name: "One", engineApi: "0.2", activate() {} });
    expect(live.add).not.toHaveBeenCalled();
    await added;
    expect(live.add).toHaveBeenCalledTimes(1);
    live.heard.get("time")!(1.5);
    stop();
    live.heard.get("time")!(1.6);
    expect(same.mock.calls).toEqual([[1.5], [1.5], [1.6]]);
    handle.dispose();
  });

  it("refuses a tile it does not have before anything is loaded", () => {
    expect(() => mount(element(), document, { tiles: ["sceen"] })).toThrow('"sceen" is not a tile');
  });
});

describe("the look a host sets", () => {
  const chrome = adaptiveChrome("#ffffff"), written = hostedChrome(chrome);
  it("reads each of the five properties first and falls back to the value worked out from the background", () => {
    expect(written["--color-ink"]).toBe(`var(--cavitas-ink, ${chrome.variables["--color-ink"]})`);
    expect(written["--panel-fill"]).toBe(`var(--cavitas-panel, ${chrome.variables["--panel-fill"]})`);
    expect(written["--color-line"]).toBe(`var(--cavitas-line, ${chrome.variables["--color-line"]})`);
    expect(written["--radius-xl"]).toBe("calc(var(--cavitas-radius, 24px) * 1)");
  });
  it("keeps a softer token's own value while its property is unset, and touches no other token", () => {
    expect(written["--color-ink-muted"]).toBe(`var(--host-ink-muted, ${chrome.variables["--color-ink-muted"]})`);
    expect(written["--host-ink-muted"]).toContain("var(--cavitas-ink)");
    expect(written["--color-danger"]).toBe(chrome.variables["--color-danger"]);
  });
});
