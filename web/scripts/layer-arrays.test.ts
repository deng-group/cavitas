/** Typed arrays in a layer: accepted in place, read a frame at a time, written only when saved. */
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import older from "./layers-0.1.0.fixture.json";
import current from "./layers-schema.fixture.json";
import { bindLayer } from "../src/engine/layers/binding";
import { ENGINE_API } from "../src/engine/layers/migrate";
import { parseLayerDescription, parseLayerOperation, type LayerDescription } from "../src/engine/layers/schema";
import { placeAt } from "../src/engine/layers/points";
import { PIECE_FLOATS, pieceRows, standsIn } from "../src/engine/layers/rows";
import { LayerSet } from "../src/engine/layers/set";
import { sha256 } from "../src/engine/layers/sha256";
import { atomColors, field, labels, lines, mesh, spheres, tube } from "../src/engine/layers/shapes";

const context = { sites: 4, frames: 3 };
const settle = () => new Promise((done) => setTimeout(done, 0));
const first = (layer: { frames: readonly any[] }) => layer.frames[0].primitives[0];

describe("arrays in place", () => {
  it("are held as they were given, and never copied by a change", async () => {
    const layers = new LayerSet(() => context), values = new Float32Array([1, 2, 3, 4]);
    await layers.set("colours", atomColors(values)); await layers.set("path", tube([[0, 0, 0], [1, 0, 0]]));
    const held = layers.descriptions().colours;
    await layers.update("path", { engineApi: ENGINE_API, visible: false });
    expect(layers.descriptions().colours).toBe(held);
    expect((held.time as any).data.atomChannels[0].values).toBe(values);
    expect(Object.isFrozen(held)).toBe(true);
  });
  it("stay the same objects when a range, or a whole layer of the same bytes, is written again", async () => {
    const layers = new LayerSet(() => context), all = Float32Array.from({ length: 12 }, (_, index) => index);
    const data = (high: number) => ({ mode: "perFrame", data: { primitives: [], atomChannels: [{ target: "color", values: { frames: all }, mapping: { map: "viridis", range: [0, high], scale: "linear" } }] } });
    const valuesOf = (id: string) => layers.entries.get(id)!.frames[0]!.atomChannels[0].values;
    await layers.set("run", { engineApi: ENGINE_API, periodicity: "none", time: data(5) } as any);
    const framed = valuesOf("run");
    await layers.update("run", { engineApi: ENGINE_API, time: data(9) } as any);
    expect(layers.entries.get("run")!.frames[0]!.atomChannels[0].mapping.range).toEqual([0, 9]);
    expect(valuesOf("run")).toBe(framed);
    await layers.remove("run");
    await layers.set("still", atomColors(new Float32Array([1, 2, 3, 4])));
    const saved = () => JSON.parse(JSON.stringify(layers.snapshot().still));
    await layers.replace({ still: saved() });
    const read = valuesOf("still");
    await layers.set("still", saved());
    expect(valuesOf("still")).toBe(read);
  });
  it("are saved as bytes with their digest, and draw the same when read back", async () => {
    const layers = new LayerSet(() => context), points = new Float64Array([0, 0, 0, 1, 2, 3]);
    await layers.set("mesh", mesh([[0, 0, 0], [1, 0, 0], [0, 1, 0]], new Uint16Array([0, 1, 2]))); await layers.set("path", tube(points));
    const saved = JSON.parse(JSON.stringify(layers.snapshot()));
    expect(Object.values<any>(saved.path.resources)[0]).toMatchObject({ dtype: "float64", shape: [6], sha256: createHash("sha256").update(new Uint8Array(points.buffer)).digest("hex") });
    expect(Object.values<any>(saved.mesh.resources).map((resource) => resource.dtype).sort()).toEqual(["float64", "uint32"]);
    expect([...first(await bindLayer(parseLayerDescription(saved.path), context)).points.xyz]).toEqual([...points]);
    expect(layers.snapshot().path).toBe(layers.snapshot().path);
  });
  it("are checked for what they are used as, naming the entry", async () => {
    const bad: [LayerDescription, string][] = [
      [spheres(new Float32Array([0, 0, NaN])), "centers.values.2: expected a finite number"],
      [spheres(new Float32Array([0, 0, 0, 1])), "centers: expected packed coordinate triples"],
      [mesh([[0, 0, 0], [1, 0, 0], [0, 1, 0]], new Float32Array([0, 1, 1.5])), "triangles.2: expected an index"],
      [spheres({ sites: new Uint32Array([4]) }), "centers.0.site: expected a site from 0 to 3"],
      [spheres([[0, 0, 0]], { values: [3], palette: [{ value: 1, color: "#ffffff", label: "one" }] }), "palette: expected an entry for every value"],
      [tube(new Float32Array(9), { paths: [0, 2] }), "paths: expected at least two points a path"],
    ];
    for (const [description, message] of bad) await expect(bindLayer(parseLayerDescription(description), context)).rejects.toThrow(message);
  });
  it("of a long list are read by one loop, and stay the list they were", async () => {
    const anchors = Array.from({ length: 400 }, (_, index) => ({ cartesian: [index, 0, 0] })), list = Array.from({ length: 400 }, (_, index) => index);
    const description = parseLayerDescription({ ...spheres(anchors as any), time: { mode: "static", data: { primitives: [{ id: "a", primitive: "spheres", centers: anchors, radii: list.map((v) => v + 1) }] } } });
    expect((description.time as any).data.primitives[0].centers).toBe(anchors);
    expect(first(await bindLayer(description, context)).centers.count).toBe(400);
    const broken = [...anchors.slice(0, 399), { cartesian: [0, 0], extra: 1 }];
    await expect(bindLayer(parseLayerDescription(spheres(broken as any)), context)).rejects.toThrow("centers.399: expected a site");
  });
  it("are read back from a page whatever their size", () => {
    const bytes = Buffer.alloc(24_000_000, 7);
    const large = { dtype: "float32", shape: [6_000_000], encoding: "base64", sha256: createHash("sha256").update(bytes).digest("hex"), data: bytes.toString("base64") };
    const layer = { engineApi: ENGINE_API, periodicity: "cell", resources: { large }, time: { mode: "static", data: { primitives: [], atomChannels: [{ target: "color", values: { resource: "large" }, mapping: { map: "viridis", range: [0, 1], scale: "linear" } }] } } };
    expect(() => parseLayerDescription(layer)).not.toThrow();
  });
  it("leave a chart's points as they are, however many", async () => {
    const points = Array.from({ length: 400 }, (_, x) => ({ x, y: x % 7 ? x : null }));
    const chart = { id: "a", label: "A", xLabel: "Frame", yLabel: "a", points, frames: Uint32Array.from(points, ({ x }) => x) };
    const bound = await bindLayer(parseLayerDescription({ ...spheres([[0, 0, 0]]), charts: [chart] }), { ...context, frames: 400 });
    expect((bound.description.charts as any)[0].points).toEqual(points);
    const layers = new LayerSet(() => ({ ...context, frames: 400 }));
    await layers.set("a", { ...spheres([[0, 0, 0]]), charts: [chart] });
    const saved = layers.snapshot().a, [written] = saved.charts!;
    expect(written).toMatchObject({ id: "a", points, frames: { resource: expect.any(String) } });
    await expect(bindLayer(parseLayerDescription(saved), { ...context, frames: 400 })).resolves.toBeTruthy();
  });
  it("draw several lines, bars, and points that belong to no frame, and are refused where they do not fit", async () => {
    const points = (count: number, step = 1) => Array.from({ length: count }, (_, i) => ({ x: i * step, y: i }));
    const bind = (chart: object) => bindLayer(parseLayerDescription({ ...spheres([[0, 0, 0]]), charts: [{ id: "a", label: "A", xLabel: "x", yLabel: "y", ...chart } as any] }), context);
    for (const chart of [{ lines: [{ label: "one", points: points(3) }, { label: "two", color: "#112233", points: points(3) }] }, { points: points(400), bars: true }, { points: points(400), frames: null }, { lines: [{ label: "one", points: points(400) }], frames: null }]) await bind(chart);
    for (const [chart, said] of [
      [{}, "points for one line, or lines for several"], [{ points: points(2), lines: [{ label: "one", points: points(2) }] }, "points for one line, or lines for several"],
      [{ bars: true, lines: [{ label: "one", points: points(2) }] }, "points for its bars"], [{ bars: true, points: points(2), frames: [0, 1] }, "bars belong to no frame"],
      [{ lines: [{ label: "one", points: points(3) }, { label: "two", points: points(3, 2) }] }, 'every line at the same x; "two" is not at those of the first'], [{ points: points(4) }, "or null where they belong to none, not 3 at 3"],
    ] as const) await expect(bind(chart)).rejects.toThrow(said);
  });
});

describe("an array that holds every frame", () => {
  it("is read as the playhead nears each frame, from a function, an array or a Source", async () => {
    const all = Float32Array.from({ length: 12 }, (_, index) => index), read = vi.fn((frame: number) => all.subarray(frame * 4, frame * 4 + 4));
    const reads: string[] = [];
    const source = { info: () => ({ randomAccess: true, latency: "lan" as const }), read: async ({ id }: { id: string }) => { reads.push(id); return all.slice(Number(id.split("/")[1]) * 4, Number(id.split("/")[1]) * 4 + 4).buffer; } };
    const served = { ...atomColors({ frames: all }, { range: [0, 11] }), resources: { all: { encoding: "source", dtype: "float32", shape: [3, 4], key: "7" } } } as any;
    const kinds: LayerDescription[] = [atomColors(read, { range: [0, 11] }), atomColors({ frames: all }), { ...served, time: { mode: "perFrame", data: { primitives: [], atomChannels: [{ target: "color", values: { frames: { resource: "all" } }, mapping: { map: "viridis", range: [0, 11], scale: "linear" } }] } } }];
    for (const description of kinds) {
      const layer = await bindLayer(parseLayerDescription(description), { ...context, source });
      expect(layer.framed).toBe(true); expect(layer.frames.map(Boolean)).toEqual([true, false, false]);
      layer.want(1); await settle();
      expect(layer.frames.map((frame) => frame && [...frame.atomChannels[0].values])).toEqual([[0, 1, 2, 3], [4, 5, 6, 7], [8, 9, 10, 11]]);
    }
    expect(read.mock.calls.flat().sort()).toEqual([0, 1, 2]); expect(reads.sort()).toEqual(["7/0", "7/1", "7/2"]);
  });
  it("given by a function is saved by save(), which reads every frame", async () => {
    const layers = new LayerSet(() => context);
    await layers.set("live", atomColors((frame) => Float32Array.from([frame, frame, frame, frame]), { range: [0, 2] }));
    expect(layers.saved()).toEqual({}); expect(() => layers.snapshot()).toThrow("save()");
    const saved = (await layers.save()).live, again = await bindLayer(parseLayerDescription(saved), context);
    again.want(2); await settle();
    expect([...again.frames[2]!.atomChannels[0].values]).toEqual([2, 2, 2, 2]);
  });
  it("that cannot be read is said, to whoever waits for the frame too", async () => {
    const failed = vi.fn(), layers = new LayerSet(() => ({ ...context, failed }));
    await layers.set("live", atomColors((frame) => { if (frame === 1) throw Error("gone"); return [0, 0, 0, 0]; }, { range: [0, 1] }));
    await expect(layers.waitFrame(1)).rejects.toThrow("gone"); expect(failed).toHaveBeenCalledOnce();
  });
});

describe("versions", () => {
  it("convert a layer 0.1.0 saved, and refuse a newer engine's by both versions", async () => {
    expect(parseLayerDescription(older)).toEqual(current.description);
    expect((await bindLayer(parseLayerDescription(older), { sites: 1, frames: 2 })).frames[0]!.primitives).toHaveLength(9);
    expect(parseLayerOperation({ operation: "update", id: "a", patch: { engineApi: "0.1.0", visible: false } })).toMatchObject({ patch: { engineApi: ENGINE_API } });
    expect(() => parseLayerDescription({ ...older, engineApi: "0.3.0" })).toThrow(/version 0\.2\.0 or older.*version 0\.3\.0/);
    expect(() => parseLayerDescription({ ...older, engineApi: "0.0.9" })).toThrow(/0\.2\.0.*0\.0\.9/);
  });
});

it("hash as SHA-256 does where the browser gives no hashing", () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000]) {
    const bytes = Uint8Array.from({ length }, (_, index) => (index * 31) % 256);
    expect(sha256(bytes), String(length)).toBe(createHash("sha256").update(bytes).digest("hex"));
  }
});

it("make lines of every two points, and texts at their places", () => {
  expect(() => labels([[0, 0, 0], [1, 1, 1]], ["a"])).toThrow("texts: expected one text a place, not 1 for 2");
  expect(labels([{ site: 2, image: [0, 0, 1] }], ["a"]).time).toMatchObject({ data: { primitives: [{ entries: [{ at: { site: 2, image: [0, 0, 1] }, text: "a" }] }] } });
  expect([...(lines([[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]]).time as any).data.primitives[0].segments]).toEqual([0, 1, 2, 3]);
  expect((labels([[1, 2, 3]], ["a"]).time as any).data.primitives[0].entries).toEqual([{ at: { cartesian: [1, 2, 3] }, text: "a" }]);
});

describe("texts by frame", () => {
  it("change their words and their places with the frame, and are saved whole", async () => {
    const layers = new LayerSet(() => context);
    await layers.set("said", labels((frame: number) => [frame, 0, 0, 0, frame, 0], (frame) => [`${frame} Å`, "still"]));
    await layers.set("follows", labels({ sites: [2] }, async (frame) => [`at ${frame}`]));
    const textsAt = async (id: string, frame: number) => { layers.entries.get(id)!.want(frame); await layers.waitFrame(frame); return layers.entries.get(id)!.frames[frame]!.primitives[0].entries; };
    expect(await textsAt("said", 2)).toEqual([{ text: "2 Å", at: { cartesian: [2, 0, 0] } }, { text: "still", at: { cartesian: [0, 2, 0] } }]);
    expect(await textsAt("follows", 1)).toEqual([{ text: "at 1", at: { site: 2 } }]);
    const saved = await layers.save(), again = await bindLayer(parseLayerDescription(saved.said), context);
    again.want(2);
    await settle();
    await settle();
    expect(again.frames[2]!.primitives[0].entries[0]).toEqual({ text: "2 Å", at: { cartesian: [2, 0, 0] } });
  });
});

it("refuse by saying what they got, and options no shape takes", async () => {
  const bind = (description: LayerDescription) => bindLayer(parseLayerDescription(description), context);
  await expect(bind(atomColors([0, 7, 0, 0], { palette: [{ value: 0, color: "#000000", label: "none" }] }))).rejects.toThrow("an entry for every value; there is none for 7, and there are 0");
  await expect(bind(atomColors([1, 2]))).rejects.toThrow("one value per unique in-range site, not 2 values for 4 sites");
  await expect(bind(atomColors([1, 2], { sites: [0, 9] }))).rejects.toThrow("one value per unique in-range site, 0 to 3, not 9 at 1");
  await expect(bind(spheres([[0, 0, 0]], { radius: new Float32Array([-1]) }))).rejects.toThrow("one positive radius per center, not -1 at 0");
  await expect(bind(field(new Float32Array(9), { shape: [2, 2, 2], level: 0.5 }))).rejects.toThrow("2 x 2 x 2 = 8, not 9");
  expect(() => parseLayerDescription(spheres([[0, 0, 0]], { radius: -1 }))).toThrow("expected number to be >0, not -1");
  expect(() => spheres([[0, 0, 0]], { colour: "#ff0000" } as any)).toThrow("layers.colour: expected one of the options this shape takes, radius, space, periodicity, color");
  expect(() => spheres([[0, 0, 0], [1, 2]])).toThrow("layers.places.1: expected x, y and z, not [1,2]");
  expect(() => lines((frame) => [frame, 0, 0, 1, 1, 1])).toThrow("layers.segments: expected pairs of point numbers");
  expect(() => lines({ frames: new Float32Array(18) })).toThrow("layers.segments: expected pairs of point numbers");
  expect(lines({ frames: new Float32Array(18) }, { segments: [0, 1] }).time.mode).toBe("perFrame");
  expect(() => atomColors([1, 2, 3, 4], { opactiy: 1 } as any)).toThrow("layers.opactiy: expected one of the options this shape takes, sites");
});

describe("the frames of a layer that a run is played with", () => {
  const frames = 40, colours = (values: any) => parseLayerDescription(atomColors(values, { range: [0, 1] }));
  const every = Float32Array.from({ length: 4 * frames }, (_, index) => Math.floor(index / 4));
  const at = (frame: number) => every.slice(4 * frame, 4 * frame + 4);
  it("are there in the draw that asks, from an array and from a function that answers at once", async () => {
    for (const values of [{ frames: every }, at]) {
      const layer = await bindLayer(colours(values), { ...context, frames });
      layer.want(30);
      expect(layer.frames[30]!.atomChannels[0].values).toEqual(at(30));
      expect([layer.has(17, false), layer.has(17, true)]).toEqual([true, true]);
    }
  });
  it("are waited for where they are on their way, and not where they were refused", async () => {
    const asked: number[] = [], open = new Map<number, (values: Float32Array) => void>();
    const read = (frame: number) => { asked.push(frame); return frame === 0 ? Promise.resolve(at(0)) : new Promise<Float32Array>((resolve) => open.set(frame, resolve)); };
    const layer = await bindLayer(colours(read), { ...context, frames, failed: () => {} });
    layer.want(0);
    expect(layer.has(1, false)).toBe(false);
    open.get(1)!(at(1)); await settle();
    expect([layer.has(1, false), layer.has(0, true)]).toEqual([true, false]);
    open.get(2)!(new Float32Array(3)); await settle();
    expect([layer.has(2, false), layer.frames[2]]).toEqual([true, null]);
    // One asked for past those read ahead is read too, once, and kept through the draws until it comes.
    expect(layer.has(20, false)).toBe(false);
    layer.want(0); layer.want(0);
    expect(asked.filter((frame) => frame === 20)).toHaveLength(1);
    open.get(20)!(at(20)); await settle();
    expect(layer.has(20, false)).toBe(true);
  });
});

describe("places at atoms with no image of their own", () => {
  const home = (site: number) => [site, 0, 0];
  const bound = async (description: LayerDescription) => (await bindLayer(parseLayerDescription(description), context)).frames[0]!.primitives[0];
  const shifts = (primitive: any, ends = 2) => { const { count, texels } = pieceRows(primitive, undefined, undefined, home); return Array.from({ length: count }, (_, row) => Array.from({ length: ends }, (__, end) => texels[row * PIECE_FLOATS + end * 4])); };

  it("stand in the copy of the box, each piece whole with the first of its points", async () => {
    expect(shifts(await bound(spheres({ sites: [3, 1] })), 1)).toEqual([[3], [1]]);
    expect(shifts(await bound(spheres([{ site: 3 }, { site: 1, image: [7, 0, 0] }])), 1)).toEqual([[3], [7]]);
    expect(shifts(await bound(lines({ sites: [3, 1, 2, 0] })))).toEqual([[3, 3], [2, 2]]);
    expect(shifts(await bound(lines({ sites: [3, 1, 2] }, { segments: [1, 2, 0, 1] })))).toEqual([[3, 3], [3, 3]]);
    expect(shifts(await bound(tube({ sites: [2, 1, 3, 0] }, { paths: [0, 2] })))).toEqual([[2, 2], [3, 3]]);
    expect(shifts(await bound(mesh({ sites: [1, 2, 3] }, [0, 1, 2])), 3)).toEqual([[1, 1, 1]]);
    expect(shifts(await bound(lines({ sites: [3, 1], images: [0, 0, 0, 1, 0, 0] })))).toEqual([[0, 1]]);
  });

  it("are told apart by the copies they stand in, and saved with no image", async () => {
    const primitive = await bound(spheres({ sites: [3, 1] }));
    expect([...standsIn(primitive, home)!]).toEqual([3, 0, 0, 1, 0, 0]);
    expect(standsIn(await bound(spheres([[0, 0, 0]])), home)).toBeNull();
    expect(placeAt((await bound(labels({ sites: [2] }, ["a"]))).anchors, 0, { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], site: () => [1, 1, 1], home })).toEqual([21, 1, 1]);
    const layers = new LayerSet(() => context);
    await layers.set("mark", spheres({ sites: [3] }));
    expect((await layers.save()).mark.time).not.toHaveProperty("data.primitives.0.centers.images");
  });
});
