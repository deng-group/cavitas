/** Installed features in a page's viewers: started, tried, kept and taken away as what is installed changes. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { featureOf, installed, installedRunner, runInstalled, type FeatureProvider, type InstalledFeature } from "../src/feature/installed";
import type { Feature, FeatureApi, Features } from "../src/feature/types";
import { ENGINE_API, satisfies } from "../src/feature/version";

const cases = JSON.parse(readFileSync(new URL("../../tests/data/feature-bundles.json", import.meta.url), "utf8")) as { engineApi: string; ranges: [string, boolean | null][] };

it("reads the version ranges the installers read", () => {
  expect(cases.engineApi).toBe(ENGINE_API);
  for (const [range, fits] of cases.ranges) expect(satisfies(range), range).toBe(fits);
});

const entry = (values: Partial<InstalledFeature> = {}): InstalledFeature => ({
  id: "org.example.paths", name: "Paths", version: "0.1.0", next: null, on: true, engineApi: ">=0.2 <0.3", script: "web/index.js", author: null, adds: null, python: false, ...values,
});

/** A machine's features and one viewer, which says what runs in it as `id@version`. */
function machine(held: InstalledFeature[], scripts: Record<string, () => unknown> = {}) {
  const log: string[] = [], told: string[] = [], runs: string[] = [];
  const versionOf = new WeakMap<object, string>();
  let heard: ((id?: string) => void) | undefined;
  const find = (id: string) => held.find((each) => each.id === id)!;
  const provider: FeatureProvider = {
    manages: true,
    list: async () => held.map((each) => ({ ...each })),
    async load({ id }, version) {
      const script = scripts[version];
      return { default: { id, activate: () => { script?.(); versionOf.set(find(id) ?? {}, version); runs.push(`${id}@${version}`); } } };
    },
    async settle(id, version, started) {
      log.push(`${version} ${started ? "started" : "did not start"}`);
      const each = find(id);
      if (each.next !== version) return;
      if (started) each.version = version;
      each.next = null;
    },
    turn: async (id, on) => { find(id).on = on; },
    remove: async (id) => { held.splice(held.indexOf(find(id)), 1); },
    subscribe(listener) { heard = listener; return () => { heard = undefined; }; },
  };
  const active = new Set<string>();
  const into: Features = {
    async add(feature) {
      if (active.has(feature.id)) throw new Error("already running");
      active.add(feature.id);
      try { await feature.activate({} as FeatureApi); } catch (error) { active.delete(feature.id); throw new Error("cavitas: it failed", { cause: error }); }
    },
    async remove(id) { active.delete(id); },
  };
  return { provider, into, log, told, runs, active, held, tell: (message: string) => void told.push(message), hear: (id?: string) => heard?.(id), listening: () => heard !== undefined };
}
afterEach(() => installedRunner()?.stop());

describe("installed features", () => {
  it("run while they are on, and go when they are turned off or removed", async () => {
    const it = machine([entry(), entry({ id: "org.example.rings", name: "Rings", on: false })]);
    const runner = runInstalled(it.provider, it.into, it.tell);
    await runner.sync();
    expect([...it.active]).toEqual(["org.example.paths"]);
    await runner.turn("org.example.rings", true);
    await runner.turn("org.example.paths", false);
    expect([...it.active]).toEqual(["org.example.rings"]);
    await runner.remove("org.example.rings");
    expect(it.active.size).toBe(0);
    expect(installed.getState().listed!.map(({ id }) => id)).toEqual(["org.example.paths"]);
    expect(it.told).toEqual([]);
  });

  it("puts a new version in place of the old one once it has started", async () => {
    const it = machine([entry({ next: "0.2.0" })]);
    await runInstalled(it.provider, it.into, it.tell).sync();
    expect(it.log).toEqual(["0.2.0 started"]);
    expect(it.runs).toEqual(["org.example.paths@0.2.0"]);
    expect(installed.getState().listed![0]).toMatchObject({ version: "0.2.0", next: null });
  });

  it("keeps the old version when the new one does not start, and says why", async () => {
    const it = machine([entry()], { "0.2.0": () => { throw new Error("no such shape"); } });
    const runner = runInstalled(it.provider, it.into, it.tell);
    await runner.sync();
    it.held[0].next = "0.2.0";
    await runner.sync();
    expect(it.runs).toEqual(["org.example.paths@0.1.0", "org.example.paths@0.1.0"]);
    expect(it.log).toEqual(["0.2.0 did not start"]);
    expect(it.told).toEqual(["Paths 0.2.0 did not start, so 0.1.0 is kept: no such shape"]);
    expect(installed.getState().troubles).toEqual({ "org.example.paths": it.told[0] });
    expect([...it.active]).toEqual(["org.example.paths"]);
  });

  it("settles a new version in the viewer that opens later", async () => {
    const it = machine([entry({ next: "0.2.0" })]);
    const later: Feature[] = [];
    const none: Features = { add: async (feature) => void later.push(feature), remove: async () => {} };
    const runner = runInstalled(it.provider, none, it.tell);
    await runner.sync();
    expect(it.log).toEqual([]);
    await later[0].activate({} as FeatureApi);
    await runner.sync();
    expect(it.log).toEqual(["0.2.0 started"]);
  });

  it("says a failure once, keeps it beside the switch, and tries again when asked", async () => {
    let broken = true;
    const it = machine([entry()], { "0.1.0": () => { if (broken) throw new Error("boom"); } });
    const runner = runInstalled(it.provider, it.into, it.tell);
    await runner.sync();
    await runner.sync();
    expect(it.told).toEqual(["Paths did not start: boom"]);
    expect(installed.getState().troubles).toEqual({ "org.example.paths": "boom" });
    broken = false;
    await runner.turn("org.example.paths", true);
    expect([...it.active]).toEqual(["org.example.paths"]);
    expect(installed.getState().troubles).toEqual({});
  });

  it("starts a feature again when its files change, and keeps it where they no longer run", async () => {
    const it = machine([entry()]);
    const runner = runInstalled(it.provider, it.into, it.tell);
    await runner.sync();
    it.hear("org.example.paths");
    await vi.waitFor(() => expect(it.runs.length).toBe(2));
    const load = it.provider.load;
    it.provider.load = async () => { throw new SyntaxError("Unexpected token"); };
    it.hear("org.example.paths");
    await vi.waitFor(() => expect(it.told).toEqual(["Paths did not start: Unexpected token"]));
    expect([...it.active]).toEqual(["org.example.paths"]);
    it.provider.load = load;
    it.hear("org.example.paths");
    await vi.waitFor(() => expect(it.runs.length).toBe(3));
    runner.stop();
    expect(it.listening()).toBe(false);
  });

  it("says a failure of a feature that is being written to whoever writes it, and asks its script anew what it fits", async () => {
    const it = machine([entry()], { "0.1.0": () => { throw new Error("boom"); } }), written: string[] = [], logged = vi.spyOn(console, "error").mockImplementation(() => {});
    it.provider.told = (id, sentence) => void written.push(`${id}: ${sentence}`);
    await runInstalled(it.provider, it.into, it.tell).sync();
    expect(written).toEqual(["org.example.paths: Paths did not start: boom"]);
    expect(logged).toHaveBeenCalledWith("cavitas: Paths did not start: boom");
    logged.mockRestore();
    const fits = vi.fn(() => false);
    expect(featureOf({ default: { activate() {}, fits } }, entry()).fits!({} as never)).toBe(false);
    expect(featureOf({ default: { activate() {} } }, entry()).fits).toBeUndefined();
  });

  it("takes a feature by its function or its object, under its manifest's names, and no other's", () => {
    const activate = () => {};
    expect(featureOf({ activate }, entry())).toMatchObject({ id: "org.example.paths", name: "Paths", engineApi: ">=0.2 <0.3" });
    expect(featureOf({ default: { id: "org.example.paths", name: "Other", icon: "M0 0", activate } }, entry())).toMatchObject({ name: "Paths", icon: "M0 0" });
    expect(() => featureOf({ default: { id: "org.example.rings", activate } }, entry())).toThrow("web/index.js calls itself org.example.rings, and its manifest org.example.paths");
    expect(() => featureOf({}, entry())).toThrow("web/index.js exports no activate(api)");
  });
});
