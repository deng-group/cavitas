import { describe, expect, it } from "vitest";
import { AtomValues, PLANE_WIDTH } from "../src/viewer/atom-values";
import { LAST_CODE, NO_VALUE, type AtomChannel } from "../src/engine/layers/atom-paint";
import type { LayerSet } from "../src/engine/layers/set";

const SITES = 3000, FRAMES = 6;
const frames = Array.from({ length: FRAMES }, (_, frame) => ({ primitives: [], atomChannels: [
  { target: "color", values: Float32Array.from({ length: SITES }, (_, site) => (site * 7 + frame) % 11), sites: null, mapping: { map: "viridis", range: [0, 10] as [number, number], scale: "linear" as const } }] }));
const layersOf = (shown = frames) => ({ sites: SITES, entries: new Map([["a", { description: { time: { mode: "perFrame" } }, frames: shown, value: (held: unknown) => held }]]) }) as unknown as LayerSet;
const sentBy = (values: AtomValues, draw: () => void): number => {
  const before = [...values.written];
  draw();
  return values.written.reduce((sum, count, plane) => sum + count - (before[plane] ?? 0), 0);
};

describe("what a layer's values send to the card", () => {
  it("sends one frame a step onto a new pair of frames, and it is not one the step draws", () => {
    const values = new AtomValues(), layers = layersOf();
    for (const time of [0.1, 0.2]) values.update(layers, time);
    expect(sentBy(values, () => values.update(layers, 0.9))).toBe(0);
    for (const frame of [1, 2, 3]) {
      const held = [...values.written];
      expect(sentBy(values, () => values.update(layers, frame + 0.1))).toBe(frame + 2 < FRAMES ? 1 : 0);
      const entries = values.uniforms.valueEntries.value.image.data as Float32Array;
      for (const plane of [entries[0], entries[12]]) expect(values.written[plane]).toBe(held[plane]);
      expect(sentBy(values, () => values.update(layers, frame + 0.5))).toBe(0);
    }
    expect(values.uniforms.atomCodes.value.image.depth).toBe(3);
  });
  it("has the next frame ready when frames are stepped through whole, either way", () => {
    const values = new AtomValues(), layers = layersOf(), plane = () => (values.uniforms.valueEntries.value.image.data as Float32Array)[0];
    for (const time of [3, 3]) values.update(layers, time);
    for (const time of [4, 5, 4, 3, 2]) {
      const held = [...values.written];
      values.update(layers, time);
      if (time !== 4 || held.length === 3) expect(values.written[plane()]).toBe(held[plane()]);
    }
  });
  it("moves the playhead, a range or a window without sending an atom", () => {
    const values = new AtomValues();
    for (const time of [0, 0]) values.update(layersOf(), time);
    const wider = frames.map((frame) => ({ ...frame, atomChannels: frame.atomChannels.map((channel) => ({ ...channel, mapping: { ...channel.mapping, range: [0, 20] as [number, number] } })) }));
    const version = values.version;
    expect(sentBy(values, () => values.update(layersOf(wider), 0))).toBe(0);
    expect(values.version).toBeGreaterThan(version);
    expect((values.uniforms.valueEntries.value.image.data as Float32Array)[5]).toBeCloseTo(10 / 20 / LAST_CODE, 10);
  });
  it("lays a site at its texel and marks the sites past a sparse channel's", () => {
    const channel = { target: "size", values: [1, 2], sites: [0, PLANE_WIDTH + 5], range: [1, 2], output: [0.5, 3] } as AtomChannel;
    const values = new AtomValues();
    values.update({ sites: SITES, entries: new Map([["a", { description: { time: { mode: "static" } }, frames: [{ primitives: [], atomChannels: [channel] }], value: (held: unknown) => held }]]) } as unknown as LayerSet, 0);
    const { data, width } = values.uniforms.atomCodes.value.image as { data: Uint16Array; width: number };
    expect([data[0], data[1], data[width + 5]]).toEqual([0, NO_VALUE, LAST_CODE]);
    expect(values.reach).toEqual({ smallest: 0.5, largest: 3, fades: false });
  });
  it("is worked out again where a layer set again stands on the plane of the last, every other number the same", () => {
    const palette = [{ value: 1, color: "#ff0000", label: "one" }], values = new AtomValues();
    const still = (sites: number[]) => ({ sites: SITES, entries: new Map([["a", { description: { time: { mode: "static" } }, value: (held: unknown) => held,
      frames: [{ primitives: [], atomChannels: [{ target: "color", values: sites.map(() => 1), sites, mapping: { palette } }] }] }]]) }) as unknown as LayerSet;
    values.update(still([0, 1, 2]), 0);
    const { version } = values;
    values.update(still([5]), 0);
    expect(values.version).toBeGreaterThan(version);
    const settled = values.version, again = still([5]);
    for (const _ of [0, 1]) values.update(again, 0);
    expect(values.version - settled).toBeLessThanOrEqual(1);
  });
});
