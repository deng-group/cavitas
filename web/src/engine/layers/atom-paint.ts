/**
 * A layer's values on the atoms, as both renderers read them from the card (`spec/engine/layers.md`, "Values on atoms").
 *
 * A channel's values become one two-byte number an atom: its place between the array's lowest and highest value, or
 * `NO_VALUE` for a site a sparse channel leaves alone. Everything else about the channel is an entry of a dozen numbers
 * (`writeEntries`), so moving a range, a threshold or a window rewrites the entry and no atom.
 */
import type { LayerSet } from "./set";
import type { BoundLayer } from "./binding";
import type { Numeric } from "./resources";
import { channelNumber, read, rgb } from "./paint";
import { framesAt, showing, standing } from "./sample";
import { scaleColor, type ColorScale } from "../colormaps";

/** The code of a site the channel leaves alone, and the largest code of a value. */
export const NO_VALUE = 0xffff;
export const LAST_CODE = 0xfffe;
/** The four targets, by the number an entry names them with. */
export const TARGETS = ["color", "size", "opacity", "visibility"] as const;
/** Colours in a strip. */
export const STRIP = 256;
/** Numbers an entry takes, four to a texel. */
export const ENTRY_NUMBERS = 12;
/** What an entry's values belong to: the frame before the playhead, the one after it, or both alike. */
export const BEFORE = 1, AFTER = 2;

/** A bound atom channel (`payload.ts`) as it is drawn now: its settings read, its palette in its mapping. */
export interface AtomChannel {
  target: (typeof TARGETS)[number];
  values: Numeric;
  sites: Numeric | null;
  mapping?: AtomMapping;
  range?: readonly [number, number];
  output?: readonly [number, number];
  threshold?: number;
  legend?: { label: string; unit?: string };
}
/** A named map, a list of colours read as one, or a palette whose colours stand for single values. */
interface AtomMapping {
  map?: ColorScale;
  palette?: readonly { value: number; color: string }[];
  range?: readonly [number, number];
  scale?: "linear" | "log";
  window?: readonly [number, number];
}
export interface AtomEntry { channel: AtomChannel; side: number }

const channelsAt = (layer: BoundLayer, frame: number): AtomChannel[] =>
  (layer.frames[Math.min(frame, layer.frames.length - 1)]?.atomChannels ?? []).map(({ palette, ...channel }) => read(palette ? { ...channel, mapping: { palette } } : channel, layer.value));

/** The channels drawn at `time`, those of the frame before the playhead and of the one after it, and how far between them it stands. */
export function entriesAt(layers: LayerSet, time: number): { entries: AtomEntry[]; phase: number } {
  const entries: AtomEntry[] = [];
  let phase = 0;
  for (const layer of layers.entries.values()) {
    const held = standing(layer, time);
    if (!held || !showing(held.layer, held.time)) continue;
    // One phase serves every layer: one that waits for a frame stands on the nearer of its own two.
    const { index: at, next, phase: past } = framesAt(held.layer, held.time === time ? time : Math.round(held.time));
    if (!past || next === at) {
      for (const channel of channelsAt(held.layer, at)) entries.push({ channel, side: BEFORE | AFTER });
      continue;
    }
    phase = past;
    for (const channel of channelsAt(layer, at)) entries.push({ channel, side: BEFORE });
    for (const channel of channelsAt(layer, next)) entries.push({ channel, side: AFTER });
  }
  return { entries, phase };
}

/** The frame the playhead comes to after those it stands between. */
export const frameAhead = (time: number, forward: boolean): number => (forward ? Math.ceil(time) + 1 : Math.floor(time) - 1);

/** The channels that differ by frame, at `frame`: what is made ready before the playhead reaches it. */
export function channelsOf(layers: LayerSet, frame: number): AtomChannel[] {
  const ahead: AtomChannel[] = [];
  for (const layer of layers.entries.values()) {
    const { visible = true, time: { mode } } = layer.description;
    if (layer.value(visible) && mode !== "static" && frame >= 0 && frame < layer.frames.length) ahead.push(...channelsAt(layer, frame));
  }
  return ahead;
}

export const hasAtomEffects = (layers: LayerSet, time: number): boolean => entriesAt(layers, time).entries.length > 0;

/** What a layer gives one atom: the full number, whatever its colour or size was rounded to on the card. */
export interface SiteValue { layer: string; target: AtomChannel["target"]; value: number; label?: string; unit?: string }
const valueOn = (channel: AtomChannel | undefined, site: number): number | undefined => {
  const at = channel?.sites ? channel.sites.indexOf(site) : site;
  return at < 0 ? undefined : channel?.values[at];
};
/** The channels of one layer that hold atom `site`, each with its value there, between two frames where the playhead is. */
function valuesIn(given: BoundLayer, now: number, site: number): { channel: AtomChannel; value: number }[] {
  const held = standing(given, now);
  if (!held || !showing(held.layer, held.time)) return [];
  const { layer, time } = held;
  const { index, next, phase } = framesAt(layer, time), later = phase ? channelsAt(layer, next) : [];
  return channelsAt(layer, index).flatMap((channel) => {
    const value = valueOn(channel, site), then = valueOn(later.find(({ target }) => target === channel.target), site);
    return value === undefined ? [] : [{ channel, value: then === undefined ? value : value + phase * (then - value) }];
  });
}
/** The values the layers drawn at `time` give atom `site`. */
export const siteValues = (layers: LayerSet, time: number, site: number): SiteValue[] => [...layers.entries].flatMap(([id, layer]) =>
  valuesIn(layer, time, site).map(({ channel: { target, legend }, value }) => ({ layer: id, target, value, ...legend })));
/** How many times its own size the layers draw atom `site` at `time`, 0 for one they hide. */
export function siteSize(layers: LayerSet, time: number, site: number): number {
  let size = 1;
  for (const layer of layers.entries.values()) for (const { channel, value } of valuesIn(layer, time, site)) {
    if (channel.target === "size") size *= channelNumber(channel, value);
    else if (channel.target !== "color" && channelNumber(channel, value) <= 0) return 0;
  }
  return size;
}
/** `siteSize` of every one of `count` atoms, or null where no layer changes a size or hides one. */
export function siteSizes(layers: LayerSet, time: number, count: number): Float32Array | null {
  let sizes: Float32Array | null = null;
  for (const given of layers.entries.values()) {
    const held = standing(given, time);
    if (!held || !showing(held.layer, held.time)) continue;
    const { layer } = held, { index, next, phase } = framesAt(layer, held.time), later = phase ? channelsAt(layer, next) : [];
    for (const channel of channelsAt(layer, index)) {
      if (channel.target === "color") continue;
      sizes ??= new Float32Array(count).fill(1);
      const then = later.find(({ target }) => target === channel.target), at = then?.sites && new Map(Array.from(then.sites, (site, place) => [site, place]));
      for (let place = 0; place < channel.values.length; place += 1) {
        const site = channel.sites ? channel.sites[place] : place, value = channel.values[place], coming = then?.values[at ? at.get(site) ?? -1 : site];
        const drawn = channelNumber(channel, coming === undefined ? value : value + phase * (coming - value));
        if (channel.target === "size") sizes[site] *= drawn;
        else if (drawn <= 0) sizes[site] = 0;
      }
    }
  }
  return sizes;
}

const logarithmic = (channel: AtomChannel): boolean => channel.mapping?.scale === "log";

interface Span { low: number; high: number }
const spans = new WeakMap<Numeric, Span>();
/** An array's lowest and highest value, found once. */
export function spanOf(values: Numeric): Span {
  let span = spans.get(values);
  if (!span) {
    let low = Infinity, high = -Infinity;
    for (let at = 0; at < values.length; at += 1) {
      const value = values[at];
      if (value < low) low = value;
      if (value > high) high = value;
    }
    spans.set(values, (span = low <= high ? { low, high } : { low: 0, high: 0 }));
  }
  return span;
}

/** Each palette value's place among the palette's colours. */
const placesIn = (palette: NonNullable<AtomMapping["palette"]>): Map<number, number> => {
  const places = new Map<number, number>();
  palette.forEach(({ value }, at) => places.set(value, at));
  return places;
};

/**
 * `channel`'s values written into `codes`, one a site. A logarithmic colour is placed by its logarithm, so small values
 * keep their share of the steps; a palette's value is the number of its colour. A value that is not a number, or that
 * the palette does not hold, leaves its site alone.
 */
export function encodeValues(channel: AtomChannel, codes: Uint16Array): void {
  const { values, sites } = channel, places = channel.mapping?.palette && placesIn(channel.mapping.palette);
  const log = logarithmic(channel), { low, high } = spanOf(values);
  const from = log ? Math.log(low) : low, scale = high > low ? LAST_CODE / ((log ? Math.log(high) : high) - from) : 0;
  if (sites || places || codes.length > values.length) codes.fill(NO_VALUE);
  for (let at = 0; at < values.length; at += 1) {
    const value = values[at], site = sites ? sites[at] : at;
    if (value !== value) codes[site] = NO_VALUE;
    else if (places) codes[site] = places.get(value) ?? NO_VALUE;
    else codes[site] = ((log ? Math.log(value) : value) - from) * scale + 0.5;
  }
}

/** Whether two channels' values are the same codes, whatever is drawn from them. */
export const codedAlike = (a: AtomChannel, b: AtomChannel): boolean => a === b || (a.values === b.values && a.sites === b.sites && logarithmic(a) === logarithmic(b) &&
  JSON.stringify(a.mapping?.palette) === JSON.stringify(b.mapping?.palette));

/** What identifies the way two frames' values are drawn: alike, the value moves between them; unlike, what is drawn does. */
function wayOf(channel: AtomChannel): string {
  return JSON.stringify({ ...channel, values: null, sites: null });
}

/** The strip a mapping's colours are read from, by atoms and by shapes alike: `STRIP` colours of a map or a list, or a palette's own, one a step. */
export function stripOf(mapping: Pick<AtomMapping, "map" | "palette">): Uint8Array {
  const strip = new Uint8Array(STRIP * 4).fill(255), { map, palette } = mapping;
  const write = (at: number, color: readonly number[]) => color.forEach((level, axis) => (strip[at * 4 + axis] = Math.round(level * 255)));
  if (palette) {
    palette.slice(0, STRIP).forEach(({ color }, at) => write(at, rgb(color)));
    return strip;
  }
  for (let at = 0; at < STRIP; at += 1) write(at, rgb(scaleColor(map!, at / (STRIP - 1))));
  return strip;
}
export const stripKey = (mapping: AtomMapping): string => JSON.stringify(mapping.palette ?? mapping.map);

/** How a code becomes a place on the channel's range: `at + code * step`, 0 at its low end and 1 at its high one. */
function placing(channel: AtomChannel): { at: number; step: number; log: number } {
  const { low, high } = spanOf(channel.values);
  if (channel.mapping?.palette) return { at: 0, step: 1 / (STRIP - 1), log: 0 };
  if (channel.target === "visibility") {
    // How far past the threshold the value stands, a quarter step in its favour, so a value equal to it passes whatever the rounding.
    const step = (high - low) / LAST_CODE, threshold = channel.threshold!;
    if (!step) return { at: low - threshold, step, log: 0 };
    const code = Math.round((threshold - low) / step);
    return { at: (0.25 - (threshold > high ? Math.max(code, LAST_CODE + 1) : code)) * step, step, log: 0 };
  }
  const [from, to] = channel.mapping?.range ?? channel.range!;
  if (from === to) return { at: 0, step: 0, log: 0 };
  if (!logarithmic(channel)) return { at: (low - from) / (to - from), step: (high - low) / (to - from) / LAST_CODE, log: 0 };
  const log = Math.log(to / from);
  return { at: Math.log(low / from) / log, step: Math.log(high / low) / log / LAST_CODE, log };
}

/**
 * The entries as the shaders read them, three texels each:
 * plane, target, side, way; at, step, log, steps in place of a gradient; then for a colour its strip and the window's low
 * end and width, and for a number the output's low end and width.
 */
export function writeEntries(entries: readonly AtomEntry[], planeOf: (channel: AtomChannel) => number, stripRow: (mapping: AtomMapping) => number, out: Float32Array): void {
  const ways = new Map<string, number>();
  entries.forEach(({ channel, side }, index) => {
    const { mapping, output } = channel, way = wayOf(channel);
    if (!ways.has(way)) ways.set(way, ways.size);
    // Two values of a palette have no value between them, so a palette is like no other entry.
    const { at, step, log } = placing(channel), [low, high] = mapping?.palette ? [0, 1] : mapping ? mapping.window ?? [0, 1] : output ?? [0, 1];
    out.set([planeOf(channel), TARGETS.indexOf(channel.target), side, mapping?.palette ? -1 - index : ways.get(way)!,
      at, step, log, mapping?.palette ? 1 : 0,
      ...(mapping ? [stripRow(mapping), low, high - low] : [low, high - low, 0]), 0], index * ENTRY_NUMBERS);
  });
}

/** The smallest and largest size an atom can be drawn at, as multiples of its own, and whether any may be see-through or hidden. */
export function reachOf(entries: readonly AtomEntry[]): { smallest: number; largest: number; fades: boolean } {
  const outputs = entries.flatMap(({ channel }) => (channel.target === "size" ? channel.output! : []));
  return {
    smallest: Math.min(1, ...outputs),
    largest: Math.max(1, ...outputs),
    fades: entries.some(({ channel }) => channel.target === "opacity" || channel.target === "visibility"),
  };
}
