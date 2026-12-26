import { describe, expect, it } from "vitest";
import { LayerSet } from "../src/engine/layers/set";
import { channelsOf, encodeValues, ENTRY_NUMBERS, entriesAt, hasAtomEffects, LAST_CODE, frameAhead, NO_VALUE, reachOf, stripOf, TARGETS, writeEntries, type AtomChannel } from "../src/engine/layers/atom-paint";
import { atomEffects, type AtomEffect } from "./atom-paint.fixture";

const SITES = 40;

/** The shaders' arithmetic (`viewer/atom-values-shader.ts`), in single precision where it matters: each number read from the codes and the entries alone. */
function drawn(layers: LayerSet, time: number): Map<number, AtomEffect> {
  const { entries, phase } = entriesAt(layers, time), rows = new Float32Array(entries.length * ENTRY_NUMBERS);
  const strips: Uint8Array[] = [], result = new Map<number, AtomEffect>();
  const codes = entries.map(({ channel }) => { const made = new Uint16Array(SITES).fill(NO_VALUE); encodeValues(channel, made); return made; });
  writeEntries(entries, (channel) => entries.findIndex((entry) => entry.channel === channel), (mapping) => strips.push(stripOf(mapping)) - 1, rows);
  const clamped = (x: number) => Math.min(1, Math.max(0, x));
  for (let site = 0; site < SITES; site += 1) {
    const before = TARGETS.map(() => ({ row: -1, place: 0 })), after = TARGETS.map(() => ({ row: -1, place: 0 }));
    for (let row = 0; row < entries.length; row += 1) {
      const [plane, target, side, , at, step] = rows.subarray(row * ENTRY_NUMBERS), code = codes[plane][site];
      if (code === NO_VALUE) continue;
      const read = { row, place: Math.fround(at + code * step) };
      if (side & 1) before[target] = read;
      if (side & 2) after[target] = read;
    }
    const effect: AtomEffect = {};
    TARGETS.forEach((name, target) => {
      const [a, b] = [before[target], after[target]];
      if (a.row < 0 && b.row < 0) return;
      const of = (row: number) => rows.subarray(row * ENTRY_NUMBERS, (row + 1) * ENTRY_NUMBERS);
      const shown = (row: number, place: number): number[] => {
        const [, , , , , , , stepped, x, y, z] = of(row);
        if (name === "visibility") return [Number(place >= 0)];
        if (name !== "color") return [x + clamped(place) * y];
        const along = (y + clamped(place) * z) * 255, low = stepped ? Math.round(along) : Math.min(254, Math.floor(along)), mix = stepped ? 0 : along - low;
        return [0, 1, 2].map((axis) => (strips[x][low * 4 + axis] * (1 - mix) + (mix ? strips[x][low * 4 + 4 + axis] * mix : 0)) / 255);
      };
      const strength = a.row >= 0 && b.row >= 0 ? 1 : a.row >= 0 ? 1 - phase : phase;
      let value: number[];
      if (a.row < 0 || b.row < 0) value = shown(Math.max(a.row, b.row), a.row < 0 ? b.place : a.place);
      else if (of(a.row)[3] === of(b.row)[3]) {
        const log = of(a.row)[6], apart = b.place - a.place;
        const top = apart > 0;
        value = shown(a.row, !log ? a.place + phase * apart : (top ? b.place : a.place) + Math.log(top ? phase + (1 - phase) * Math.exp(-log * apart) : 1 - phase + phase * Math.exp(log * apart)) / log);
      } else { const [p, q] = [shown(a.row, a.place), shown(b.row, b.place)]; value = p.map((v, k) => v + phase * (q[k] - v)); }
      if (name === "color") { effect.color = value; effect.colorStrength = strength; } else effect[name] = 1 + strength * (value[0] - 1);
    });
    if (Object.keys(effect).length) result.set(site, effect);
  }
  return result;
}

const wave = (frame: number, scale = 1, shift = 0) => Array.from({ length: SITES }, (_, i) => shift + scale * (0.5 + 0.5 * Math.sin(1.7 * i + 0.9 * frame)));
const colour = (frame: number, mapping: object = {}) => ({ target: "color", values: wave(frame), mapping: { map: "viridis", range: [0.1, 0.8], scale: "linear", ...mapping } });
const some = [0, 3, 4, 11, 27];
const pick = (values: number[], sites = some) => sites.map((site) => values[site]);
const perFrame = (frames: (object[] | null)[]) => ({ mode: "perFrame", frames: frames.map((atomChannels) => atomChannels && { primitives: [], atomChannels }) });
const still = (atomChannels: object[]) => ({ mode: "static", data: { primitives: [], atomChannels } });

const cases: Record<string, Record<string, object>> = {
  "a colour moving between frames": { a: perFrame([0, 1, 2].map((frame) => [colour(frame)])) },
  "a logarithmic colour over six decades in a window": { a: perFrame([0, 1, 2].map((frame) => [{ target: "color", values: wave(frame).map((v) => 10 ** (6 * v - 3)), mapping: { map: "turbo", range: [1e-3, 1e3], scale: "log", window: [0.2, 0.9] } }])) },
  "two maps": { a: perFrame([0, 1, 2].map((frame) => [colour(frame, { map: frame % 2 ? "turbo" : "viridis" })])) },
  "a range that differs by frame": { a: perFrame([0, 1, 2].map((frame) => [colour(frame, { range: [0, 1 + frame] })])) },
  "a channel in one frame of two": { a: perFrame([[colour(0)], [], [colour(2)]]) },
  "sites that come and go": { a: perFrame([0, 1, 2].map((frame) => { const sites = some.map((site) => site + frame); return [{ ...colour(frame), values: pick(wave(frame), sites), sites }, { target: "opacity", values: pick(wave(frame), sites), sites, range: [0, 1], output: [0.1, 0.9] }]; })) },
  "size, opacity and visibility": { a: perFrame([0, 1, 2].map((frame) => [{ target: "size", values: wave(frame, 3, -1), range: [-1, 1], output: [0.4, 1.8] }, { target: "opacity", values: wave(frame), range: [0, 1], output: [1, 0.2] }, { target: "visibility", values: wave(frame), threshold: 0.4 }])) },
  "values equal to the threshold": { a: perFrame([0, 1, 2].map((frame) => [{ target: "visibility", values: Array.from({ length: SITES }, (_, i) => (i * 7 + frame) % 11), threshold: 3 }])) },
  "values far from zero": { a: perFrame([0, 1, 2].map((frame) => [colour(frame, { range: [-123456.8, -123456.7] })].map((c) => ({ ...c, values: wave(frame, 0.1, -123456.8) })))) },
  "one value everywhere, a range of one value": { a: still([{ target: "color", values: Array(SITES).fill(2), mapping: { map: "viridis", range: [2, 2], scale: "linear" } }, { target: "visibility", values: Array(SITES).fill(2), threshold: 2 }]) },
  "a threshold no value reaches": { a: still([{ target: "visibility", values: wave(0), threshold: 1.0000001 }]) },
  "two layers on sites of their own": { a: still([{ ...colour(0), values: pick(wave(0)), sites: some }]), b: perFrame([0, 1, 2].map((frame) => [{ ...colour(frame, { map: "turbo" }), values: [0.3, 0.6 / (frame + 1)], sites: [1, 2] }])) },
  "a hidden layer": { a: { ...still([colour(0)]), hidden: true } },
};

describe("a layer's values on the atoms, read back from two bytes an atom", () => {
  for (const [name, described] of Object.entries(cases)) it(`${name} are those of the values themselves`, async () => {
    const layers = new LayerSet(() => ({ sites: SITES, frames: 3 }));
    for (const [id, { hidden, ...time }] of Object.entries(described) as [string, any][]) await layers.set(id, { engineApi: "0.1.0", periodicity: "none", time, ...(hidden ? { visible: false } : {}) } as any);
    for (const time of [0, 0.25, 0.5, 1, 1.9, 2]) {
      const asked = atomEffects(layers, time) ?? new Map<number, AtomEffect>(), got = drawn(layers, time);
      expect(hasAtomEffects(layers, time)).toBe(asked.size > 0);
      expect([...got.keys()].sort()).toEqual([...asked.keys()].sort());
      for (const [site, effect] of asked) {
        const read = got.get(site)!;
        expect(Object.keys(read).sort()).toEqual(Object.keys(effect).sort());
        for (const key of ["colorStrength", "size", "opacity", "visibility"] as const) if (effect[key] !== undefined) expect(read[key]).toBeCloseTo(effect[key]!, 3);
        effect.color?.forEach((level, axis) => expect(Math.abs(read.color![axis] - level) * 255).toBeLessThan(3.1));
      }
    }
  });

  const encoded = (channel: Partial<AtomChannel>, sites: number) => { const codes = new Uint16Array(sites); encodeValues({ sites: null, ...channel } as AtomChannel, codes); return [...codes]; };
  it("sets a value apart for sites a sparse channel, a gap or a palette leaves alone", () => {
    expect(encoded({ values: new Float32Array([5, 7]), sites: new Uint32Array([1, 3]) }, 4)).toEqual([NO_VALUE, 0, NO_VALUE, LAST_CODE]);
    expect(encoded({ values: new Float64Array([1, NaN, 3]) }, 3)).toEqual([0, NO_VALUE, LAST_CODE]);
    expect(encoded({ values: [4, 9, 5], mapping: { palette: [{ value: 9, color: "#ff0000" }, { value: 4, color: "#00ff00" }], range: [0, 1] } }, 3)).toEqual([1, 0, NO_VALUE]);
  });
  it("reads a list of colours as a gradient and a palette as steps", () => {
    const list = stripOf({ map: ["#000000", "#ff0000", "#ffffff"], range: [0, 1] });
    expect([...list.subarray(0, 4), ...list.subarray(255 * 4)]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    expect(list[127 * 4]).toBe(254);
    const palette = stripOf({ palette: [{ value: 9, color: "#ff0000" }, { value: 4, color: "#00ff00" }], range: [0, 1] });
    expect([...palette.subarray(0, 8)]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  });
  it("names what comes next and how far the sizes reach", async () => {
    const layers = new LayerSet(() => ({ sites: SITES, frames: 3 }));
    await layers.set("a", { engineApi: "0.1.0", periodicity: "none", time: cases["size, opacity and visibility"].a } as any);
    expect([frameAhead(0, true), frameAhead(0.4, true), frameAhead(1.4, false), frameAhead(1, false)]).toEqual([1, 2, 0, 0]);
    expect(channelsOf(layers, 2)).toEqual(layers.entries.get("a")!.frames[2]!.atomChannels);
    expect(channelsOf(layers, 3)).toEqual([]);
    expect(reachOf(entriesAt(layers, 0).entries)).toEqual({ smallest: 0.4, largest: 1.8, fades: true });
  });
});
