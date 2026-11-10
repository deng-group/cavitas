import { describe, it, expect, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { kernelSource, staticSource } from "../src/library/source";

describe("library boundaries", () => {
  it("imports both built entries without touching browser globals", () => {
    const script = `
      for (const name of ['window', 'document', 'HTMLElement', 'customElements'])
        Object.defineProperty(globalThis, name, { get() { throw new Error('accessed ' + name); } });
      await import(${JSON.stringify(new URL('../dist-lib/index.js', import.meta.url).href)});
      await import(${JSON.stringify(new URL('../dist-lib/react.js', import.meta.url).href)});
    `;
    expect(() => execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: resolve(import.meta.dirname, "..") })).not.toThrow();
  });
  it("exports the engine smoother from the built studio entry", async () => {
    const { smoother } = await import("../dist-lib/index.js");
    expect(Array.from(smoother([1, 4, 1], { damping: 0 }))).toEqual([1, 4, 1]);
    const fitted = smoother([1, 4, 1], { damping: 10 });
    expect(fitted[1]).toBeLessThan(4);
    expect(fitted[0]).toBeGreaterThan(1);
  });
  for (const [name, make, latency] of [["kernel", kernelSource, "lan"], ["static", staticSource, "disk"]] as const) {
    it(`${name} reads resource routes, counts bytes and unsubscribes`, async () => {
      const fetcher = vi.fn(async () => new Response(Uint8Array.of(2, 3, 4)));
      vi.stubGlobal("fetch", fetcher);
      try {
        const source = make("/pieces/run/");
        const bytes = vi.fn(); const stop = source.onBytes!(bytes);
        const signal = new AbortController().signal;
        for (const [kind, path] of [["scene-page", "scene"], ["chunk", "chunk"], ["frame", "frame"], ["whole-frame", "whole"]] as const) {
          expect(new Uint8Array(await source.read({ kind, id: "2/3" }, signal))).toEqual(Uint8Array.of(2, 3, 4));
          expect(fetcher).toHaveBeenLastCalledWith(`/pieces/run/${path}/2/3`, { signal });
        }
        expect(source.info()).toEqual({ randomAccess: true, latency });
        expect(bytes).toHaveBeenCalledTimes(4); stop();
        await source.read({ kind: "chunk", id: "gaps/0" }, signal);
        expect(bytes).toHaveBeenCalledTimes(4);
        const controller = new AbortController(); controller.abort();
        await expect(source.read({ kind: "frame", id: "0" }, controller.signal)).rejects.toThrow();
      } finally { vi.unstubAllGlobals(); }
    });
    it(`${name} refuses a missing resource`, async () => {
      vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
      try { await expect(make("/missing").read({ kind: "chunk", id: "0/0" }, new AbortController().signal)).rejects.toThrow("HTTP 404"); }
      finally { vi.unstubAllGlobals(); }
    });
  }
});
