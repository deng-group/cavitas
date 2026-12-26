import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import fixture from "./layers-schema.fixture.json";
import { bindLayer } from "../src/engine/layers/binding";
import { LayerSet } from "../src/engine/layers/set";
import { ENGINE_API } from "../src/engine/layers/migrate";
import { anchorAt, type Points } from "../src/engine/layers/points";
import type { LayerDescription } from "../src/engine/layers/schema";

const context = { sites: 1, frames: 2 };
const description = () => structuredClone(fixture.description) as LayerDescription;
const one = (channel?: any): LayerDescription => ({ engineApi: ENGINE_API, periodicity: "cell", time: { mode: "static", data: { primitives: [], ...(channel ? { atomChannels: [channel] } : {}) } } });
describe("bound layer transactions", () => {
  it("binds the accepted fixture without modifying its source", async () => {
    const input = description(), before = structuredClone(input);
    const bound = await bindLayer(input, context);
    expect(input).toEqual(before); expect(bound.frames[0]!.primitives).toHaveLength(9);
  });
  for (const [name, mutate, field] of [
    ["site bounds", (d: any) => d.time.data.primitives[0].centers[0].site = 1, "centers.0.site"],
    ["radius count", (d: any) => d.time.data.primitives[0].radii = [], "radii"],
    ["triangle bounds", (d: any) => d.time.data.primitives[5].triangles = [0, 1, 9], "indices"],
    ["sample time order", (d: any) => d.time.data.primitives[1].sampleFrames = [1, 0], "sampleFrames"],
    ["box rank", (d: any) => d.time.data.primitives[6].edges[1] = [1, 0, 0], "edges"],
    ["ellipsoid axes", (d: any) => d.time.data.primitives[7].axes[0] = [2, 0, 0], "axes"],
    ["label reference", (d: any) => d.time.data.primitives[4].entries[0].at.point = 9, "label reference"],
    ["grid length", (d: any) => d.time.data.primitives[8].field.values = [0], "field.values"],
    ["chart order", (d: any) => d.charts[0].points[1].x = 0, "points.x"],
    ["log domain", (d: any) => d.time.data.atomChannels[0].mapping.scale = "log", "positive log"],
    ["setting values", (d: any) => d.settings.values.draw = 1, "settings.schema.values"],
    ["setting metadata", (d: any) => delete d.settings.schema.properties.draw.label, "settings.draw.label"],
  ] as [string, (d: any) => void, string][]) it(`refuses ${name}`, async () => {
    const d = description(); mutate(d); await expect(bindLayer(d, context)).rejects.toThrow(field);
  });
  it("resolves, verifies and embeds owned Source bytes", async () => {
    const bytes = new Float32Array([0, 0, 0, 1, 0, 0]), hash = createHash("sha256").update(new Uint8Array(bytes.buffer)).digest("hex");
    const d = one(); d.resources = { path: { encoding: "source", dtype: "float32", shape: [2, 3], key: "path", sha256: hash } };
    (d.time as any).data.primitives = [{ id: "path", primitive: "tube", points: { space: "cartesian", values: { resource: "path" } }, radius: .1 }];
    let reads = 0;
    const source = { read: async (key: any) => { reads++; expect(key).toEqual({ kind: "layer", id: "path" }); return bytes.buffer; }, info: () => ({ randomAccess: true, latency: "memory" as const }) };
    const bound = await bindLayer(d, { ...context, source }), points: Points = bound.frames[0]!.primitives[0].points;
    expect(reads).toBe(1);
    expect(Array.from({ length: points.count }, (_, i) => anchorAt(points, i))).toEqual([{ cartesian: [0, 0, 0] }, { cartesian: [1, 0, 0] }]);
    const layers = new LayerSet(() => ({ ...context, source }));
    await layers.set("path", d);
    const saved = layers.snapshot().path;
    expect(saved.resources!.path).toMatchObject({ encoding: "base64", sha256: hash });
    await bindLayer(saved, context);
    d.resources.path.sha256 = "0".repeat(64);
    await expect(bindLayer(d, { ...context, source })).rejects.toThrow("sha256");
  });
  it("preserves the last layer after failed updates and ownership conflicts", async () => {
    const layers = new LayerSet(() => context), channel = { target: "opacity", values: [.5], range: [0, 1], output: [0, 1] };
    await layers.set("a", one(channel)); const before = layers.snapshot();
    await expect(layers.set("b", one(channel))).rejects.toThrow("already owned by layer a");
    expect(layers.snapshot()).toEqual(before);
    await expect(layers.update("a", { engineApi: ENGINE_API, time: null } as any)).rejects.toThrow("patch");
    expect(layers.snapshot()).toEqual(before);
    await layers.update("a", { engineApi: ENGINE_API, visible: false });
    expect(layers.snapshot().a.visible).toBe(false);
    await layers.remove("a"); await layers.remove("a"); expect(layers.entries.size).toBe(0);
    layers.dispose(); await expect(layers.set("b", one())).rejects.toBeDefined();
  });
  it("validates chronological identity before publishing a series", async () => {
    const p = { primitive: "spheres", id: "a", parents: [], centers: [{ cartesian: [0, 0, 0] }], radii: 1 };
    const d: any = { ...one(), time: { mode: "series", frames: [{ primitives: [p] }, { primitives: [{ ...p, id: "b", parents: ["missing"] }] }] } };
    await expect(bindLayer(d, context)).rejects.toThrow("parents");
    d.time.frames[1].primitives[0] = { ...p, parents: ["a"] }; await bindLayer(d, context);
  });
  it("waits for pending capture data without holding the mutation queue", async () => {
    const layers = new LayerSet(() => context);
    const d: LayerDescription = { ...one(), time: { mode: "perFrame", frames: [{ primitives: [] }, null] } };
    await layers.set("a", d);
    let complete = false; const capture = layers.waitFrame(1).then(() => { complete = true; });
    await Promise.resolve(); expect(complete).toBe(false);
    await layers.update("a", { engineApi: ENGINE_API, time: { mode: "perFrame", frames: [{ primitives: [] }, { primitives: [] }] } });
    await capture; expect(complete).toBe(true);
    await expect(layers.update("a", { engineApi: "0.3.0" } as any)).rejects.toThrow();
    await layers.waitFrame(0); // a refused transaction never poisons valid saved state
    layers.dispose();
  });
});
