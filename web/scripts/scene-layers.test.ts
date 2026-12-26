/** Layers worked out from the scene, and the rest of what a feature reads and changes of a viewer (`spec/engine/extensions.md`, `spec/engine/layers.md`). */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LayerDescription } from "../src/engine/layers/schema";
import type { Marks, SceneInputs } from "../src/engine/scene-layers";
import { carryOut } from "../src/lib/agent";
import { addFeature, removeFeature } from "../src/feature/registry";
import { useWork } from "../src/feature/surfaces";
import type { Feature, FeatureApi } from "../src/feature/types";
import { startBuiltIn } from "../src/features";
import { cavityLayer } from "../src/features/cavity/layer";
import { cavityMarks } from "../src/features/cavity/marks";
import { layersFor, savedLayers, showLayer } from "../src/state/layers";
import { layersKey, sceneLayersFor } from "../src/state/scene-layers";
import { createRuntime, disposeRuntime, type Runtime } from "../src/state/runtime";
import { useScene } from "../src/state/store";
import type { SceneDocument } from "../src/types";
import { SettingsSchema } from "../src/settings/schema";

const cavity = (label: string, x: number, radius: number) => ({ index: 0, label, group: label[0], family: 0, sizeGroup: 0, radius, diameter: 2 * radius,
  cartesian: [x, 5, 5], fractional: [x / 10, 0.5, 0.5], planeOffset: [0, 0, 0], boundaryImages: [], color: "#e63946", occupied: false });
const scene = {
  version: 10, title: "two cavities",
  lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 },
  sites: [{ symbol: "C", cartesian: [1, 1, 1], fractional: [0.1, 0.1, 0.1] }],
  guestIndices: [], bonds: [], crossBonds: [], copies: [], cavities: [cavity("A1", 5, 2), cavity("B1", 9, 1)], guests: [], repeat: {}, style: { showCavities: true },
} as unknown as SceneDocument;

const opened: Runtime[] = [];
const open = (boot: Record<string, unknown> = {}) => { const runtime = createRuntime({ __CAVITAS_SCENE__: scene, ...boot }); opened.push(runtime); return runtime; };
afterEach(() => { for (const runtime of opened.splice(0)) disposeRuntime(runtime); });
const feature = (activate: Feature["activate"]): Feature => ({ id: "org.example.spots", name: "Spots", engineApi: ">=0.2 <0.3", activate });
const drawn = (runtime: Runtime) => {
  const { document, settings, cavityOverrides: overrides } = useScene.of(runtime).getState();
  return sceneLayersFor(runtime).of({ document, settings, overrides });
};

describe("a layer worked out from the scene", () => {
  it("is asked once a scene and a setting, again when it says so, and goes with its feature", async () => {
    const runtime = open(), asked = vi.fn(() => ({ waiting: true }));
    let again!: () => void;
    await addFeature(runtime, feature((api) => { again = api.layers.follow("spots", asked); }));
    expect(drawn(runtime).map(({ id }) => id)).toEqual(["org.example.spots:spots"]);
    drawn(runtime);
    expect(asked).toHaveBeenCalledTimes(1);
    useScene.of(runtime).getState().patch({ fog: 0.5 });
    drawn(runtime);
    expect(asked).toHaveBeenCalledTimes(2);
    again();
    drawn(runtime);
    expect(asked).toHaveBeenCalledTimes(3);
    sceneLayersFor(runtime).show("org.example.spots:spots", false);
    expect(drawn(runtime)).toEqual([]);
    await removeFeature(runtime, "org.example.spots");
    expect(sceneLayersFor(runtime).ids()).toEqual([]);
  });

  it("draws nothing when it throws, and says so once", async () => {
    const told = vi.fn(), runtime = open({ __CAVITAS_ERROR__: told });
    await addFeature(runtime, feature((api) => { api.layers.follow("spots", () => { throw new Error("no such grid"); }); }));
    drawn(runtime);
    useScene.of(runtime).getState().patch({ fog: 0.5 });
    expect(drawn(runtime)).toEqual([]);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("draws shapes among the viewer's layers, the last of several changes and no other, and never saves them", async () => {
    const runtime = open(), layers = layersFor(runtime), bound = vi.spyOn(layers, "set");
    let again!: () => void, radius = 0.1, shapes: LayerDescription | null = null;
    await addFeature(runtime, feature((api) => { again = api.layers.follow("spots", () => ({ shapes: shapes ??= api.shapes.spheres([[1, 1, 1]], { radius }) })); }));
    const held = () => (layers.entries.get("org.example.spots:spots")?.frames[0]!.primitives[0] as any)?.radii;
    const settle = async () => { await new Promise((done) => setTimeout(done)); await layers.settled(); };
    await settle();
    expect(held()).toBeCloseTo(0.1);
    useScene.of(runtime).getState().patch({ fog: 0.5 });
    await settle();
    expect(bound).toHaveBeenCalledTimes(1);
    for (radius of [0.2, 0.3, 0.4]) { shapes = null; again(); }
    await settle();
    expect(held()).toBeCloseTo(0.4);
    expect(bound).toHaveBeenCalledTimes(2);
    expect([savedLayers(runtime), useScene.of(runtime).getState().document.layers]).toEqual([undefined, undefined]);
    await showLayer(runtime, "org.example.spots:spots", false);
    await settle();
    expect(layers.entries.size).toBe(0);
    await showLayer(runtime, "org.example.spots:spots", true);
    await settle();
    expect(layers.entries.size).toBe(1);
    await removeFeature(runtime, "org.example.spots");
    expect([layers.entries.size, sceneLayersFor(runtime).ids()]).toEqual([0, []]);
  });

  it("says by the feature's name which shapes it cannot draw, and draws the next", async () => {
    const told = vi.fn(), runtime = open({ __CAVITAS_ERROR__: told }), layers = layersFor(runtime);
    let again!: () => void, site = 9;
    await addFeature(runtime, feature((api) => {
      const at = new Map([9, 0].map((each) => [each, api.shapes.spheres({ sites: [each] })]));
      again = api.layers.follow("spots", () => ({ shapes: at.get(site) }));
    }));
    await layers.settled();
    expect(told.mock.calls.map(([error]) => error.message)).toEqual([expect.stringMatching(/^cavitas: Spots \(org\.example\.spots\) failed in its layer spots: .*a site from 0 to 0/)]);
    site = 0;
    again();
    await new Promise((done) => setTimeout(done));
    await layers.settled();
    expect(layers.entries.size).toBe(1);
  });

  it("is not saved with the scene", async () => {
    const runtime = open();
    startBuiltIn(runtime);
    expect(drawn(runtime)).toHaveLength(1);
    expect(useScene.of(runtime).getState().document.layers).toBeUndefined();
  });
});

describe("the cavities' layer", () => {
  const settings = SettingsSchema.parse({ showCavities: true });
  const overrides = {};
  const inputs = (more: Partial<SceneInputs> = {}): SceneInputs => ({ document: scene, settings, overrides, ...more });
  const key = (layer: ReturnType<ReturnType<typeof cavityLayer>>) => layersKey([{ id: "cavities", layer: layer! }], "marks");

  it("answers with the same marks until something they are drawn from changes", () => {
    const describe = cavityLayer(), first = key(describe(inputs()));
    expect(key(describe(inputs({ settings: { ...settings, fog: 0.9 } })))).toBe(first);
    expect(key(describe(inputs({ document: { ...scene, title: "another name" } })))).toBe(first);
    expect(key(describe(inputs({ settings: { ...settings, cavityOpacity: 0.9 } })))).not.toBe(first);
    expect(key(describe(inputs({ overrides: { A1: { hidden: true } } })))).not.toBe(first);
  });

  it("draws what the page lists, each as its settings and its own say", () => {
    const { shown, paint, still }: Marks<any> = cavityMarks(inputs({ settings: { ...settings, cavityProbeRadius: 1.5 }, overrides: { A1: { color: "#123456", opacity: 0.7 } } }));
    expect(shown(still).map(({ name }) => name)).toEqual(["A1"]);
    expect(paint(still[0])).toEqual({ color: "#123456", opacity: 0.7, badge: "A1" });
    expect(cavityMarks(inputs({ settings: { ...settings, cavityMode: "channels" } })).paint(cavityMarks(inputs()).still[0]).hidden).toBe(true);
  });
});

describe("what a feature reads and changes of its viewer", () => {
  const given = async (runtime: Runtime) => {
    let api!: FeatureApi;
    await addFeature(runtime, feature((received) => { api = received; }));
    return api;
  };

  it("reads and changes the scene, and stops hearing it once it is gone", async () => {
    const runtime = open(), heard = vi.fn(), api = await given(runtime);
    api.scene.subscribe(heard);
    api.scene.update(({ settings }) => ({ settings: { ...settings, showCavities: false } }));
    expect(useScene.of(runtime).getState().settings.showCavities).toBe(false);
    expect([api.scene.frame(), api.scene.member(), heard.mock.calls.length]).toEqual([0, null, 1]);
    await removeFeature(runtime, "org.example.spots");
    useScene.of(runtime).getState().patch({ showCavities: true });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("asks several commands about one held picture of the run, whatever changes since", async () => {
    const requests: { snapshot: number; held: boolean; asRead: boolean; ended: boolean }[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const runtime = open({ __CAVITAS_COMPUTE__: async ({ snapshot, held, asRead, signal }: { snapshot: number; held: boolean; asRead: boolean; signal: AbortSignal }) => {
      await gate;
      requests.push({ snapshot, held, asRead, ended: signal.aborted });
      return {};
    } });
    const api = await given(runtime), held = await api.run.hold({ asRead: true });
    expect(api.canCompute()).toBe("host");
    const about = api.compute("search", {}, { held }), now = api.compute("search", {});
    useScene.of(runtime).setState(({ document }) => ({ document: { ...document, sites: [...(document.sites as [])] } as SceneDocument }));
    await expect(now).rejects.toThrow("the run changed");
    release();
    await expect(about).resolves.toEqual({ values: {}, arrays: {}, layers: {} });
    expect(requests.map(({ snapshot, held, asRead, ended }) => [snapshot, held, asRead, ended])).toEqual([[held.snapshot, true, true, false], [held.snapshot, false, false, true]]);
  });

  it("shows its work on the badge and answers an agent, until it goes", async () => {
    const runtime = open(), api = await given(runtime);
    api.working("count", { said: "Counting…" });
    api.agent({ state: { spots: () => 7 }, methods: { countSpots: ({ least }) => ({ result: { least } }) } });
    expect([...useWork.of(runtime).getState().works.values()]).toEqual([{ said: "Counting…" }]);
    expect(await carryOut({ method: "view.countSpots", params: { least: 2 } } as never, runtime)).toEqual({ result: { least: 2 } });
    await removeFeature(runtime, "org.example.spots");
    expect(useWork.of(runtime).getState().works.size).toBe(0);
    expect(await carryOut({ method: "view.countSpots", params: {} } as never, runtime)).toHaveProperty("error");
  });
});
