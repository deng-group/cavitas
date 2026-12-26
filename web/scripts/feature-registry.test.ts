import { afterEach, describe, expect, it, vi } from "vitest";
import { addFeature, plainLayers, removeFeature, startFeatures, troubleTold, useFeatures } from "../src/feature/registry";
import { eventsOf } from "../src/feature/events";
import { useScene } from "../src/state/store";
import { settingValue, useContributed, writeContributed } from "../src/feature/settings";
import { checkTiles } from "../src/feature/tile-names";
import type { EventValues, Feature, FeatureApi, Hit } from "../src/feature/types";
import { ENGINE_API, satisfies } from "../src/feature/version";
import type { LayerDescription } from "../src/engine/layers/schema";
import { applyKeywords, keywordList } from "../src/lib/keywords";
import { layersFor, savedLayers, showLayer, useLayerList } from "../src/state/layers";
import { usePicked } from "../src/state/picked";
import { publishPlayhead } from "../src/state/playhead";
import { disposeRuntime, type Runtime } from "../src/state/runtime";
import { setFrame } from "../src/state/frame-list";
import { framesOf, scene, viewer } from "./feature.fixture";

const under = vi.hoisted(() => ({ hit: null as Hit | null, asked: 0 }));
vi.mock("../src/viewer/hit", () => ({ hitAt: async () => { under.asked += 1; return under.hit; } }));
Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));

const made: Runtime[] = [];
const open = (boot: Record<string, unknown> = {}, document = scene(10, { frames: framesOf(5) })) => {
  const runtime = viewer(document, boot);
  made.push(runtime);
  return runtime;
};
afterEach(() => { for (const runtime of made.splice(0)) disposeRuntime(runtime); under.hit = null; });

const feature = (activate: Feature["activate"], values: Partial<Feature> = {}): Feature => ({ id: "org.example.diffusion-paths", name: "Diffusion Paths", engineApi: ">=0.2 <0.3", activate, ...values });
const path = (): LayerDescription => ({ engineApi: "0.1.0", periodicity: "none", time: { mode: "static", data: { primitives: [
  { id: "path", primitive: "tube", points: [{ cartesian: [0, 0, 0] }, { cartesian: [1, 1, 1] }], radius: 0.1 }] } } }) as LayerDescription;
const RADIUS = { type: "number", default: 0.1, minimum: 0.02, maximum: 1, label: "Path radius" } as const;
const settle = () => new Promise((done) => setTimeout(done, 5));

describe("the versions a feature asks for", () => {
  it.each([
    [">=0.2 <0.3", "0.2.0", true], [">=0.2 <0.3", "0.3.0", false], [">=0.2 <0.3", "0.1.9", false], ["^0.2", "0.2.7", true], ["^0.2.3", "0.2.1", false],
    ["^1.2", "1.9.0", true], ["~0.2.1", "0.2.9", true], ["~0.2.1", "0.3.0", false], ["0.2", "0.2.4", true], ["0.2.x", "0.2.4", true], ["=0.2.0", "0.2.1", false],
    [">0.2", "0.2.5", false], ["<=0.2", "0.2.5", true], [">= 0.2", "0.2.0", true], ["0.1 || 0.2", "0.2.0", true], ["*", "9.0.0", true], ["latest", "0.2.0", null],
  ])("%s takes %s: %s", (range, version, expected) => expect(satisfies(range, version)).toBe(expected));

  it("refuses a feature outside its range, naming both versions, and one that cannot be named or run", async () => {
    const runtime = open(), activate = vi.fn();
    await expect(addFeature(runtime, feature(activate, { engineApi: ">=0.3 <0.4" }))).rejects.toThrow(`Diffusion Paths (org.example.diffusion-paths) requires engineApi >=0.3 <0.4; running engineApi is ${ENGINE_API}`);
    await expect(addFeature(runtime, feature(activate, { engineApi: "new" }))).rejects.toThrow("as a range");
    await expect(addFeature(runtime, feature(activate, { id: "paths" }))).rejects.toThrow("reversed domain name");
    await expect(addFeature(runtime, feature(undefined as never))).rejects.toThrow("activate(api)");
    expect(activate).not.toHaveBeenCalled();
    expect(useFeatures.of(runtime).getState().features).toEqual([]);
  });
});

describe("a feature's life", () => {
  it("receives the members the specification lists and no other", async () => {
    let api!: FeatureApi;
    await addFeature(open(), feature((given) => { api = given; }));
    expect(Object.keys(api).sort()).toEqual(["agent", "canCompute", "command", "compute", "layers", "notice", "on", "panel", "run", "scene", "settings", "shapes", "ui", "working"]);
    expect(Object.keys(api.shapes).sort()).toEqual(expect.arrayContaining(["arrows", "atomColors", "field", "labels", "lines", "mesh", "spheres", "tube"]));
  });

  it("leaves nothing behind after twenty additions and removals", async () => {
    const runtime = open(), layers = layersFor(runtime), events = eventsOf(runtime);
    await layers.set("mine", path());
    const heard = vi.fn();
    const busy = feature(async (api) => {
      api.settings({ radius: RADIUS });
      for (const event of ["click", "hover", "selection", "frame", "time", "setting", "run"] as const) api.on(event, heard);
      api.command("Again", () => {});
      api.panel(() => {});
      await api.layers.set("path", path());
      await api.layers.set("path 2".replace(" ", "-"), path());
    });
    for (let cycle = 0; cycle < 20; cycle += 1) {
      await addFeature(runtime, busy);
      expect([...layers.entries.keys()]).toHaveLength(3);
      await removeFeature(runtime, busy.id);
    }
    expect([...layers.entries.keys()]).toEqual(["mine"]);
    expect(useFeatures.of(runtime).getState().features).toEqual([]);
    expect(useContributed.of(runtime).getState().settings.size).toBe(0);
    expect((["click", "hover", "selection", "frame", "time", "setting", "run"] as const).filter((event) => events.listening(event))).toEqual([]);
    setFrame(3, runtime);
    expect(heard).not.toHaveBeenCalled();
  });

  it("takes away what a feature is still setting while it is removed, and refuses its calls after", async () => {
    const runtime = open();
    let api!: FeatureApi, go!: () => void;
    const added = addFeature(runtime, feature(async (given) => { api = given; void given.layers.set("early", path()); await new Promise<void>((done) => { go = done; }); await given.layers.set("late", path()); }));
    await removeFeature(runtime, "org.example.diffusion-paths");
    go();
    await added;
    expect(layersFor(runtime).entries.size).toBe(0);
    await expect(api.layers.set("after", path())).rejects.toThrow("Diffusion Paths (org.example.diffusion-paths) has been removed");
    expect(() => api.command("After", () => {})).toThrow("has been removed");
  });

  it("names a feature that throws in activate, takes back what it had registered, and runs the others", async () => {
    const told = vi.fn();
    const good = feature(async (api) => { await api.layers.set("path", path()); }, { id: "org.example.good", name: "Good" });
    const bad = feature(async (api) => { await api.layers.set("path", path()); throw new Error("no atom 12"); });
    const runtime = open({ __CAVITAS_ERROR__: told, __CAVITAS_FEATURES__: [bad, good] });
    startFeatures(runtime);
    await vi.waitFor(() => expect(told).toHaveBeenCalled());
    await vi.waitFor(() => expect([...layersFor(runtime).entries.keys()]).toEqual(["org.example.good:path"]));
    expect(told.mock.calls[0][0].message).toBe("cavitas: Diffusion Paths (org.example.diffusion-paths) failed in activate: no atom 12");
    expect(useFeatures.of(runtime).getState().features.map(({ name }) => name)).toEqual(["Good"]);
  });

  it("says a failing handler once by name and goes on telling the others", async () => {
    const told = vi.fn(), heard = vi.fn(), runtime = open({ __CAVITAS_ERROR__: told });
    await addFeature(runtime, feature((api) => { api.on("frame", () => { throw new Error("broken"); }); api.on("frame", async () => { throw new Error("later"); }); api.on("frame", heard); }));
    setFrame(1, runtime); setFrame(2, runtime);
    await settle();
    expect(heard.mock.calls).toEqual([[1], [2]]);
    expect(told.mock.calls.map(([error]) => error.message)).toEqual(["cavitas: Diffusion Paths (org.example.diffusion-paths) failed in its frame handler: broken", "cavitas: Diffusion Paths (org.example.diffusion-paths) failed in its frame handler: later"]);
  });

  it("names once a listener that holds the page, a slow followed layer, and a layer set frame after frame", async () => {
    const runtime = open(), told: string[] = [], clock = vi.spyOn(performance, "now"), warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tell = (_id: string, sentence: string) => told.push(sentence);
    troubleTold.add(tell);
    let now = 0, each = 90, api!: FeatureApi;
    clock.mockImplementation(() => now);
    await addFeature(runtime, feature((given) => { api = given; given.on("frame", () => { now += each; }); }));
    for (let frame = 1; frame < 3; frame += 1) setFrame(frame, runtime);
    expect(told).toEqual([]);
    for (const frame of [3, 1, 2]) setFrame(frame, runtime);
    expect(told).toEqual(["cavitas: Diffusion Paths (org.example.diffusion-paths) is slow: its frame handler held the page for 270 ms of a second"]);
    expect(useFeatures.of(runtime).getState().features[0].slow).toBe("Diffusion Paths is slow: its frame handler held the page for 270 ms of a second");
    each = 0;
    for (let set = 0; set < 25; set += 1) { now += 16; await api.layers.set("path", path()); }
    expect(told).toHaveLength(2);
    expect(told[1]).toContain("its layer path was set 20 times within a second");
    const again = api.layers.follow("heavy", () => { now += 300; return null; });
    await settle(); again(); await settle();
    expect(told.at(-1)).toContain("the function of its layer heavy held the page for 600 ms");
    expect(warn).toHaveBeenCalledTimes(3);
    troubleTold.delete(tell);
    clock.mockRestore(); warn.mockRestore();
  });

  it("refuses the same feature twice in one viewer and runs it in two", async () => {
    const one = open(), two = open(), activate = vi.fn();
    await addFeature(one, feature(activate));
    await expect(addFeature(one, feature(activate))).rejects.toThrow("already running here");
    await addFeature(two, feature(activate));
    expect(activate).toHaveBeenCalledTimes(2);
  });
});

describe("a feature's layers", () => {
  it("stand under its own names, apart from plain layers and from another feature's", async () => {
    const runtime = open();
    for (const id of ["org.example.one", "org.example.two"]) await addFeature(runtime, feature(async (api) => { await api.layers.set("path", path()); await api.layers.update("path", { charts: [] }); }, { id, name: id }));
    await layersFor(runtime).set("mine", path());
    const listed = useLayerList.of(runtime).getState().layers, { features } = useFeatures.of(runtime).getState();
    expect(listed.map(({ id }) => id)).toEqual(["org.example.one:path", "org.example.two:path", "mine"]);
    expect(plainLayers(listed, features).map(({ id }) => id)).toEqual(["mine"]);
  });

  it("stay hidden with their eye when the feature draws them anew", async () => {
    const runtime = open();
    let api!: FeatureApi;
    await addFeature(runtime, feature(async (given) => { api = given; await api.layers.set("path", path()); }));
    const id = "org.example.diffusion-paths:path", visible = () => useLayerList.of(runtime).getState().layers[0].visible;
    await showLayer(runtime, id, false);
    await api.layers.set("path", path());
    expect(visible()).toBe(false);
    await showLayer(runtime, id, true);
    await api.layers.set("path", path());
    expect(visible()).toBe(true);
  });
});

describe("a feature's settings", () => {
  const declaring = async (runtime: Runtime) => {
    let api!: FeatureApi, settings!: ReturnType<typeof declare>;
    const declare = (given: FeatureApi) => given.settings({ radius: RADIUS, beforeNow: { type: "integer", default: 200, minimum: 1, label: "Frames shown" }, shown: { type: "boolean", default: true, label: "Shown" }, tint: { type: "string", format: "color", default: "#ff0000", label: "Tint" } });
    await addFeature(runtime, feature(async (given) => { api = given; settings = declare(given); await given.layers.set("path", path()); }));
    return { api, settings };
  };

  it("are named inside a layer as a reference that carries nothing else, and read and written by its value", async () => {
    const runtime = open(), { settings } = await declaring(runtime);
    expect(JSON.stringify(settings.radius)).toBe('{"setting":"radius"}');
    expect(structuredClone(settings.radius)).toEqual({ setting: "radius" });
    settings.radius.value = 0.4;
    expect(settings.radius.value).toBe(0.4);
    expect(settingValue(runtime, "org.example.diffusion_paths", "radius")).toBe(0.4);
    expect(() => { settings.radius.value = 3; }).toThrow("settings.radius: expected a number from 0.02 to 1, not 3");
  });

  it("travel with the layer at the values on screen, without binding it again", async () => {
    const runtime = open(), { settings } = await declaring(runtime);
    const layers = layersFor(runtime), id = "org.example.diffusion-paths:path", bound = layers.entries.get(id);
    const drawn = vi.fn();
    layers.subscribe(drawn);
    settings.radius.value = 0.7;
    expect(drawn).toHaveBeenCalledTimes(1);
    expect(layers.entries.get(id)).toBe(bound);
    expect(savedLayers(runtime)[id].settings).toMatchObject({ namespace: "org.example.diffusion_paths", values: { radius: 0.7, beforeNow: 200, shown: true } });
  });

  it("are told to the feature by its own names, and to a host by theirs", async () => {
    const runtime = open(), own: EventValues["setting"][] = [], host: EventValues["setting"][] = [];
    const { api, settings } = await declaring(runtime);
    api.on("setting", (value) => own.push(value));
    eventsOf(runtime).on("setting", (value) => host.push(value));
    settings.shown.value = false;
    expect(own).toEqual([{ name: "shown", value: false }]);
    expect(host).toEqual([{ name: "org.example.diffusion_paths.shown", value: false }]);
  });

  it("are Python keywords and agent options, checked all or none", async () => {
    const runtime = open();
    await declaring(runtime);
    expect(keywordList(runtime).find(({ python }) => python === "org_example_diffusion_paths_before_now")).toMatchObject({ annotation: "int", default: 200, app: "Diffusion Paths", label: "Frames shown" });
    expect(applyKeywords(runtime, { org_example_diffusion_paths_radius: 0.5, org_example_diffusion_paths_tint: "red" })).toMatchObject({ error: expect.stringContaining("a colour written #rrggbb") });
    expect(settingValue(runtime, "org.example.diffusion_paths", "radius")).toBe(0.1);
    expect(applyKeywords(runtime, { org_example_diffusion_paths_radius: 0.5, fog: 0.3 })).toEqual({ applied: ["org_example_diffusion_paths_radius", "fog"] });
    expect(settingValue(runtime, "org.example.diffusion_paths", "radius")).toBe(0.5);
  });

  it("are refused by saying what they got, as an event nobody tells is", async () => {
    const refused = (property: object) => addFeature(open(), feature((api) => { api.settings({ level: property as never }); })).then(() => "taken", (error: Error) => error.message);
    expect(await refused({ type: "number", default: 5, minimum: 3, maximum: 2, label: "Level" })).toContain("settings.level: expected a minimum below the maximum, not 3 and 2");
    expect(await refused({ type: "number", default: 5, max: 9, label: "Level" })).toContain("settings.level.max: expected one of what a setting of type number takes: type, default, label, help, minimum");
    expect(await refused({ type: "slider", default: 5, label: "Level" })).toContain('settings.level.type: expected one of number, integer, boolean, string, not "slider"');
    expect(await refused({ type: "integer", default: 0.5, label: "Level" })).toContain("settings.level.default: expected a whole number, not 0.5");
    const event = addFeature(open(), feature((api) => { api.on("clicked" as never, () => {}); })).then(() => "taken", (error: Error) => error.message);
    expect(await event).toContain('on: expected one of the events click, hover, selection, frame, time, setting, run, not "clicked"');
  });

  it("take a new range when they are declared again, and keep a value that still fits", async () => {
    const runtime = open();
    await addFeature(runtime, feature((api) => {
      const level = (maximum: number) => api.settings({ level: { type: "number", default: 1, minimum: 0, maximum, label: "Level" } }).level;
      const first = level(10);
      first.value = 4;
      level(5);
      expect(first.value).toBe(4);
      expect(() => { first.value = 6; }).toThrow("a number from 0 to 5");
      level(3);
      expect(first.value).toBe(1);
    }));
  });

  it("are refused by name when a row could not show them", async () => {
    const runtime = open();
    await expect(addFeature(runtime, feature((api) => { api.settings({ radius: { type: "number", default: 0.1 } as never }); }))).rejects.toThrow("settings.radius.label");
    await expect(addFeature(runtime, feature((api) => { api.settings({ radius: { ...RADIUS, default: 7 } }); }))).rejects.toThrow("settings.radius.default: expected a number from 0.02 to 1");
    await expect(addFeature(runtime, feature((api) => { api.settings({ "my radius": RADIUS }); }))).rejects.toThrow("settings.my radius");
  });
});

describe("a plain layer's settings", () => {
  const property = { ...RADIUS, help: "", scope: "figure", place: "scene" };
  const settings = (radius: number) => ({ namespace: "tracks", schema: { type: "object", properties: { radius: property } }, values: { radius } });
  it("stand without a feature, follow a value given anew, and keep a hand's value through any other change", async () => {
    const runtime = open(), layers = layersFor(runtime), now = () => settingValue(runtime, "tracks", "radius");
    await layers.set("a", { ...path(), settings: settings(0.3) } as LayerDescription);
    expect(now()).toBe(0.3);
    writeContributed(runtime, "tracks.radius", 0.6);
    await layers.update("a", { engineApi: "0.1.0", charts: [] } as never);
    expect(now()).toBe(0.6);
    await layers.set("a", { ...path(), settings: settings(0.2) } as LayerDescription);
    expect(now()).toBe(0.2);
    await layers.remove("a");
    expect(now()).toBeUndefined();
  });
  it("are kept by the feature that takes the layers up when a session is opened again", async () => {
    const id = "org.example.diffusion-paths:path", saved = { ...path(), settings: { ...settings(0.8), namespace: "org.example.diffusion_paths" } };
    const runtime = open({}, scene(10, { frames: framesOf(5), layers: { [id]: saved } as never }));
    await layersFor(runtime).ready;
    await addFeature(runtime, feature(async (api) => { api.settings({ radius: RADIUS }); await api.layers.set("path", path()); }));
    expect(settingValue(runtime, "org.example.diffusion_paths", "radius")).toBe(0.8);
    expect(useContributed.of(runtime).getState().settings.get("org.example.diffusion_paths.radius")!.definition.app).toBe("Diffusion Paths");
  });
});

describe("events", () => {
  it("tell clicks in the order they were made, a piece by the feature's own layer name", async () => {
    const runtime = open(), own: unknown[] = [], host: unknown[] = [];
    await addFeature(runtime, feature((api) => { api.on("click", (hit) => own.push(hit)); }));
    eventsOf(runtime).on("click", (hit) => host.push(hit));
    under.hit = { kind: "piece", layer: "org.example.diffusion-paths:path", shape: "path", number: 4, point: [0, 0, 0] };
    eventsOf(runtime).click(5, 5);
    under.hit = null;
    eventsOf(runtime).click(6, 6);
    await settle();
    expect(own).toEqual([{ kind: "piece", layer: "path", shape: "path", number: 4, point: [0, 0, 0] }, null]);
    expect((host[0] as { layer: string }).layer).toBe("org.example.diffusion-paths:path");
  });

  it("ask what is under the pointer only while somebody listens, and once at a time", async () => {
    const events = eventsOf(open()), heard: unknown[] = [];
    under.asked = 0;
    events.hover({ x: 1, y: 1 });
    await settle();
    expect(under.asked).toBe(0);
    const stop = events.on("hover", (hit) => heard.push(hit));
    under.hit = { kind: "atom", site: 1, image: [0, 0, 0], point: [2, 2, 2] };
    for (let at = 0; at < 50; at += 1) events.hover({ x: at, y: 1 });
    await settle();
    expect(under.asked).toBeLessThanOrEqual(2);
    events.hover(null);
    expect(heard.at(-1)).toBeNull();
    stop();
    expect(events.listening("hover")).toBe(false);
  });

  it("ask again only after four times what the last answer took", async () => {
    const events = eventsOf(open()), clock = vi.spyOn(performance, "now");
    let now = 0;
    clock.mockImplementation(() => now);
    under.asked = 0;
    const stop = events.on("hover", () => { now += 25; });
    under.hit = { kind: "atom", site: 1, image: [0, 0, 0], point: [2, 2, 2] };
    events.hover({ x: 1, y: 1 });
    await settle();
    now = 99;
    events.hover({ x: 2, y: 1 });
    await settle();
    expect(under.asked).toBe(1);
    now = 100;
    await settle();
    expect(under.asked).toBe(2);
    stop();
    clock.mockRestore();
  });

  it("tell the frame, the playhead between frames and the picked atoms", () => {
    const runtime = open(), events = eventsOf(runtime), frames: number[] = [], times: number[] = [], picked: number[] = [];
    events.on("frame", (frame) => frames.push(frame));
    events.on("time", (time) => times.push(time));
    events.on("selection", (atoms) => picked.push(atoms.length));
    setFrame(2, runtime); setFrame(2, runtime);
    publishPlayhead(2.5, runtime); publishPlayhead(2.5, runtime);
    usePicked.of(runtime).getState().set([{ site: 0, image: [0, 0, 0], offset: [0, 0, 0] }]);
    expect([frames, times, picked]).toEqual([[2], [2.5], [1]]);
  });

  it("tell when the run's coordinates changed, and not when the playhead moved", () => {
    const runtime = open(), told: number[] = [];
    eventsOf(runtime).on("run", (number) => told.push(number));
    setFrame(2, runtime);
    useScene.of(runtime).setState({ framePoses: { 1: {} } });
    useScene.of(runtime).setState({ framePoses: { 1: {}, 2: {} } });
    expect(told).toHaveLength(2);
    expect(told[1]).not.toBe(told[0]);
  });
});

it("refuses a tile no viewer has, and takes a feature's id before the feature comes", () => {
  expect(() => checkTiles(["structure", "layers", "org.example.later"])).not.toThrow();
  expect(() => checkTiles(["strcture"])).toThrow('"strcture" is not a tile');
});
