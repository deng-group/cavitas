import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import fixture from "./layers-schema.fixture.json";
import { ContributionsSchema } from "../src/engine/layers/contributions";
import { layerJsonSchemas } from "../src/engine/layers/json";
import { LayerDescriptionSchema, LayerOperationSchema, LayerPatchSchema, parseLayerDescription } from "../src/engine/layers/schema";
import { AnchorsSchema, ResourceSchema } from "../src/engine/layers/values";

const example = () => structuredClone(fixture.description);
describe("layer payload review candidate", () => {
  it("retains all nine primitives, all anchors and contributions on a JSON round trip", () => {
    const parsed = parseLayerDescription(JSON.parse(JSON.stringify(example())));
    expect(parsed).toEqual(example());
    expect(new Set(parsed.time.mode === "static" && parsed.time.data.primitives.map(p => p.primitive)).size).toBe(9);
  });
  for (const { label, path, value, field } of fixture.invalidMutations) {
    it(`refuses ${label} naming ${field}`, () => {
      const description = example();
      let target: any = description;
      for (const key of path.slice(0, -1)) target = target[key];
      target[path.at(-1)!] = value;
      expect(() => parseLayerDescription(description)).toThrow(field);
    });
  }
  it("does not accept non-JSON numbers or live renderer objects", () => {
    for (const value of [NaN, Infinity, -Infinity]) {
      const description = example();
      (description.time.data.primitives[1] as any).radius = value;
      expect(() => parseLayerDescription(description)).toThrow("radius");
    }
    expect(LayerDescriptionSchema.safeParse({ ...example(), renderer: () => {} }).success).toBe(false);
    expect(AnchorsSchema.safeParse(new Float32Array([0, 0, 0])).success).toBe(false);
  });
  it("names the permitted variants for every invalid discriminant", () => {
    const checks: [(string | number)[], string, string][] = [
      [["periodicity"], "automatic", "cell"],
      [["time", "mode"], "automatic", "static | perFrame | series"],
      [["window", "mode"], "automatic", "absolute | playhead"],
      [["time", "data", "primitives", 8, "field", "kind"], "mesh", "scalar | labelled"],
      [["time", "data", "atomChannels", 0, "target"], "energy", "color | size | opacity | visibility"],
    ];
    for (const [path, value, expected] of checks) {
      const description = example();
      let target: any = description;
      for (const key of path.slice(0, -1)) target = target[key];
      target[path.at(-1)!] = value;
      expect(() => parseLayerDescription(description)).toThrow(expected);
    }
    expect(() => parseLayerDescription({ ...example(), resources: {
      positions: { dtype: "float32", shape: [1], sha256: "0".repeat(64), encoding: "arrow" },
    } })).toThrow("resources.positions.encoding: expected base64 | source");
  });
  it("distinguishes pending frames, empty frames and explicit series births", () => {
    for (const mode of ["perFrame", "series"] as const) {
      expect(parseLayerDescription({ ...example(), time: { mode, frames: [null, { primitives: [] }] } }).time)
        .toEqual({ mode, frames: [null, { primitives: [] }] });
    }
    const tube = example().time.data.primitives[1];
    const frames = [{ primitives: [{ ...tube, parents: [] }] }, { primitives: [{ ...tube, parents: ["path"] }] }];
    expect(LayerDescriptionSchema.safeParse({ ...example(), time: { mode: "series", frames } }).success).toBe(true);
    delete (frames[0].primitives[0] as any).parents;
    expect(LayerDescriptionSchema.safeParse({ ...example(), time: { mode: "series", frames } }).success).toBe(false);
  });
  it("permits only versioned top-level replacement patches and layer operations", () => {
    expect(LayerPatchSchema.parse({ engineApi: "0.1.0", window: null, time: { mode: "static", data: { primitives: [] } } }))
      .toEqual({ engineApi: "0.1.0", window: null, time: { mode: "static", data: { primitives: [] } } });
    for (const bad of [{ window: null }, { engineApi: "0.2.0" }, { engineApi: "0.1.0", primitives: [] }, { engineApi: "0.1.0", time: null }]) {
      expect(LayerPatchSchema.safeParse(bad).success).toBe(false);
    }
    for (const operation of [
      { operation: "set", id: "path", description: example() },
      { operation: "update", id: "path", patch: { engineApi: "0.1.0", charts: [] } },
      { operation: "remove", id: "path" },
    ]) expect(LayerOperationSchema.parse(operation)).toEqual(operation);
  });
  it("accepts inline and source resources without wire paths or arbitrary encodings", () => {
    const resource = { dtype: "float32", shape: [1, 3], sha256: "0".repeat(64), encoding: "source", key: "positions" };
    expect(ResourceSchema.parse(resource)).toEqual(resource);
    expect(ResourceSchema.safeParse({ ...resource, encoding: "arrow" }).success).toBe(false);
    expect(ResourceSchema.safeParse({ ...resource, path: "/positions.bin" }).success).toBe(false);
    const { key: _, ...inline } = resource;
    expect(ResourceSchema.safeParse({ ...inline, encoding: "base64", data: "AAAA" }).success).toBe(true);
    expect(ResourceSchema.safeParse({ ...inline, encoding: "base64", data: "AA" }).success).toBe(false);
    expect(AnchorsSchema.parse({ space: "site", sites: [0], images: [1, 0, -1] })).toEqual({ space: "site", sites: [0], images: [1, 0, -1] });
  });
  it("declares labelled fields and each atom-channel transfer explicitly", () => {
    const description = example();
    const data: any = description.time.data;
    data.primitives.at(-1).field = { ...data.primitives.at(-1).field, kind: "labelled", labels: [1, 1, 1, 1, 1, 1, 1, 1],
      strengths: [1, 1, 1, 1, 1, 1, 1, 1], palette: [{ label: 1, color: "#abcdef", opacity: .5 }] };
    data.atomChannels.push({ target: "size", values: [0, 1], range: [0, 1], output: [1, 2] },
      { target: "opacity", values: [0, 1], range: [0, 1], output: [0, 1] },
      { target: "visibility", values: [0, 1], threshold: .5 });
    expect(parseLayerDescription(description)).toEqual(description);
    data.atomChannels[2].output[1] = 2;
    expect(() => parseLayerDescription(description)).toThrow("atomChannels.2.output.1");
  });
  it("keeps contributions declarative and bundle paths contained", () => {
    const contributions = { commands: [{ id: "org.example.run", label: "Run" }],
      panels: [{ id: "org.example.panel", label: "Paths", entry: "web/panel.js" }],
      layers: [{ id: "org.example.paths", label: "Paths", description: example() }], settings: "settings.schema.json" };
    expect(ContributionsSchema.parse(contributions)).toEqual(contributions);
    for (const entry of ["../panel.js", "/panel.js", "https://example.org/panel.js", "web/../panel.js", "web/panel.js?run"]) {
      expect(ContributionsSchema.safeParse({ ...contributions, panels: [{ ...contributions.panels[0], entry }] }).success).toBe(false);
    }
  });
  it("publishes the exact current Zod contracts for Python and the channel", () => {
    for (const [name, content] of Object.entries(layerJsonSchemas())) {
      expect(readFileSync(resolve(import.meta.dirname, "../../cavitas/studio/assets", name), "utf8"), name).toBe(content);
    }
  });
});
