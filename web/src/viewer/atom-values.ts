/**
 * The atoms' values as the card holds them (`spec/engine/layers.md`, "Values on atoms"): a two-byte number an atom for each channel drawn, a layer of one texture each; an entry of twelve numbers a channel; and a strip of 256 colours a map.
 *
 * A plane is sent when a frame of a channel is first drawn, and the next frame's is sent the draw after, so a step that moves onto it sends nothing it needs. Between frames only `valuePhase` moves.
 */
import { DataArrayTexture, DataTexture, FloatType, NearestFilter, RedIntegerFormat, RGBAFormat, UnsignedByteType, UnsignedShortType } from "three";
import { channelsOf, codedAlike, encodeValues, ENTRY_NUMBERS, entriesAt, frameAhead, reachOf, STRIP, stripKey, stripOf, writeEntries, type AtomChannel, type AtomEntry } from "../engine/layers/atom-paint";
import type { LayerSet } from "../engine/layers/set";

/** Texels across a plane; the shaders say the same number. */
export const PLANE_WIDTH = 2048;

function planesOf(sites: number, planes: number): DataArrayTexture {
  const height = Math.max(1, Math.ceil(sites / PLANE_WIDTH));
  const made = new DataArrayTexture(new Uint16Array(PLANE_WIDTH * height * planes), PLANE_WIDTH, height, planes);
  made.format = RedIntegerFormat;
  made.type = UnsignedShortType;
  made.internalFormat = "R16UI";
  return made;
}

function texelsOf<Data extends Float32Array | Uint8Array>(data: Data, width: number): DataTexture {
  const made = new DataTexture(data as Data & ArrayBufferView<ArrayBuffer>, width, data.length / 4 / width, RGBAFormat, data instanceof Uint8Array ? UnsignedByteType : FloatType);
  made.magFilter = made.minFilter = NearestFilter;
  made.needsUpdate = true;
  return made;
}

const sameNumbers = (a: Float32Array, b: Float32Array): boolean => a.length === b.length && a.every((value, at) => value === b[at]);

export class AtomValues {
  /** What the shaders read (`viewer/atom-values-shader.ts`), one object for every material, so a write reaches them all. */
  readonly uniforms = { atomCodes: { value: planesOf(1, 1) }, valueEntries: { value: texelsOf(new Float32Array(ENTRY_NUMBERS), 3) },
    valueStrips: { value: texelsOf(new Uint8Array(STRIP * 4), STRIP) }, valueCount: { value: 0 }, valuePhase: { value: 0 } };
  /** How many times each plane was written, for a card that sends planes by itself (`gpu/atom-looks.ts`). */
  written: number[] = [0];
  /** Counts every change to what the atoms look like. */
  version = 0;
  reach = reachOf([]);
  private held: { channel: AtomChannel | null; usedAt: number }[] = [{ channel: null, usedAt: 0 }];
  private strips: string[] = [];
  private clock = 0;
  private forward = true;
  private time = 0;

  /** The values of `layers` at `time`, sent where the card has not got them; whether any are drawn. */
  update(layers: LayerSet, time: number): boolean {
    if (time !== this.time) this.forward = time > this.time;
    const { entries, phase } = entriesAt(layers, time);
    const { valueCount, valuePhase } = this.uniforms;
    if (phase !== valuePhase.value || entries.length !== valueCount.value) this.version += 1;
    this.time = time;
    valuePhase.value = phase;
    valueCount.value = entries.length;
    if (!entries.length) return false;
    this.clock += 1;
    const sent = this.hold(entries.map(({ channel }) => channel), layers.sites);
    // A layer set again may stand on the plane of the one before it, with every other number the same.
    if (sent) this.version += 1;
    else this.hold(channelsOf(layers, frameAhead(time, this.forward)), layers.sites);
    this.describe(entries);
    return true;
  }

  /** Give every plane back, for a scene nothing is drawn on. */
  clear(): void {
    this.uniforms.atomCodes.value.dispose();
    this.uniforms.atomCodes.value = planesOf(1, 1);
    this.held = [{ channel: null, usedAt: 0 }];
    this.written = [0];
    this.version += 1;
  }

  dispose(): void {
    const { atomCodes, valueEntries, valueStrips } = this.uniforms;
    for (const { value } of [atomCodes, valueEntries, valueStrips]) value.dispose();
  }

  private planeOf(channel: AtomChannel): number {
    return this.held.findIndex((held) => held.channel && codedAlike(held.channel, channel));
  }

  /** Put `channels` on planes of their own, over those unused longest; how many were written. */
  private hold(channels: readonly AtomChannel[], sites: number): number {
    const missing: AtomChannel[] = [];
    for (const channel of channels) {
      const plane = this.planeOf(channel);
      if (plane >= 0) this.held[plane].usedAt = this.clock;
      else if (!missing.some((other) => codedAlike(other, channel))) missing.push(channel);
    }
    if (!missing.length) return 0;
    const free = () => this.held.filter(({ usedAt }) => usedAt < this.clock).length;
    if (this.uniforms.atomCodes.value.image.height * PLANE_WIDTH < sites) this.resize(sites, missing.length);
    else if (free() < missing.length) this.resize(sites, this.held.length + missing.length - free());
    const texture = this.uniforms.atomCodes.value, codes = texture.image.data as Uint16Array, texels = PLANE_WIDTH * texture.image.height;
    for (const channel of missing) {
      const plane = this.held.reduce((oldest, { usedAt }, at) => (usedAt < this.held[oldest].usedAt ? at : oldest), 0);
      this.held[plane] = { channel, usedAt: this.clock };
      encodeValues(channel, codes.subarray(plane * texels, (plane + 1) * texels));
      texture.addLayerUpdate(plane);
      this.written[plane] = (this.written[plane] ?? 0) + 1;
    }
    texture.needsUpdate = true;
    return missing.length;
  }

  /** The same planes in a texture of `planes`, or empty ones for another number of sites. */
  private resize(sites: number, planes: number): void {
    const before = this.uniforms.atomCodes.value, made = planesOf(sites, planes);
    const same = made.image.height === before.image.height;
    if (same) (made.image.data as Uint16Array).set(before.image.data as Uint16Array);
    this.held = Array.from({ length: planes }, (_, at) => (same && this.held[at]) || { channel: null, usedAt: 0 });
    this.written = this.held.map((_, at) => (this.written[at] ?? 0) + 1);
    if (same) this.held.forEach(({ channel }, at) => channel && made.addLayerUpdate(at));
    before.dispose();
    this.uniforms.atomCodes.value = made;
  }

  /** Write the entries and the strips they name, where they changed. */
  private describe(entries: readonly AtomEntry[]): void {
    const rows = new Float32Array(entries.length * ENTRY_NUMBERS), maps: Parameters<typeof stripOf>[0][] = [], keys: string[] = [];
    writeEntries(entries, (channel) => this.planeOf(channel), (mapping) => {
      const key = stripKey(mapping);
      if (!keys.includes(key)) { keys.push(key); maps.push(mapping); }
      return keys.indexOf(key);
    }, rows);
    const { valueEntries, valueStrips } = this.uniforms;
    if (!sameNumbers(rows, valueEntries.value.image.data as Float32Array)) {
      valueEntries.value.dispose();
      valueEntries.value = texelsOf(rows, ENTRY_NUMBERS / 4);
      this.reach = reachOf(entries);
      this.version += 1;
    }
    if (keys.length && keys.join() !== this.strips.join()) {
      this.strips = keys;
      const data = new Uint8Array(maps.length * STRIP * 4);
      maps.forEach((mapping, at) => data.set(stripOf(mapping), at * STRIP * 4));
      valueStrips.value.dispose();
      valueStrips.value = texelsOf(data, STRIP);
      this.version += 1;
    }
  }
}
