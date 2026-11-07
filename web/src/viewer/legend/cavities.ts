import type { CavityDocument } from "../../types";
import type { LabelRun } from "../labels";
import type { PaintScale } from "../cavity-paint";
import { scaleColor } from "../../lib/size-color";
import { ASCENT, DESCENT, MIDDLE, plain, superscript, titled, type Block, type Pen } from "./blocks";
import { swatches } from "./swatches";

/**
 * What a cavity marker's colour means: the colour bar its free radius is read
 * off, or under group colouring one swatch per family.
 *
 * The bar is the markers' own scale, read from `cavityPaint`: the same colours
 * in the same window, ends pinned by `cavitySizeRange` included, and each tick
 * where `position` puts its radius, so a log or rank spacing places ticks as it
 * places colours. A volume is the volume of a sphere of the free radius, and a
 * volume tick stands where its radius does.
 */

export type Quantity = "radius" | "volume";

export interface CavityLegendEntry {
  kind: "cavities";
  quantity: Quantity;
  layout: "row" | "column";
  /** The bar's length and thickness, CSS pixels. */
  length: number;
  thickness: number;
  size: number;
  /** Values in the quantity's unit to mark; null marks the scale's two ends. */
  ticks: number[] | null;
  /** Null takes the quantity's own title; empty sets none. */
  title: LabelRun[] | null;
  /** The swatches' opacity; null takes the markers' `cavityOpacity`. */
  opacity: number | null;
}

export interface Omitted {
  kind: string;
  reason: string;
}

const volumeOf = (radius: number) => (4 / 3) * Math.PI * radius ** 3;
const radiusOf = (volume: number) => Math.cbrt((3 * volume) / (4 * Math.PI));

/** The quantity's own title: "Free radius (Å)" or "Cavity volume (Å³)". */
export function defaultTitle(quantity: Quantity): LabelRun[] {
  return quantity === "radius" ? plain("Free radius (Å)") : [...plain("Cavity volume (Å"), superscript("3"), ...plain(")")];
}

/**
 * Labels for `values`, with the fewest decimals from `least` up that tells them
 * apart: two for a radius, none for a volume, more only when two would read alike.
 */
export function tickTexts(values: readonly number[], least: number): string[] {
  for (let decimals = least; decimals < least + 3; decimals += 1) {
    const texts = values.map((value) => value.toFixed(decimals));
    if (new Set(texts).size === new Set(values).size) return texts;
  }
  return values.map((value) => value.toFixed(least + 3));
}

export interface Tick {
  value: number;
  radius: number;
  /** Along the bar from its small end, 0 to 1. */
  along: number;
  text: string;
}

/** The ticks to mark, and the ones outside the scale's range, left out by name. */
export function ticksOf(entry: CavityLegendEntry, scale: PaintScale): { ticks: Tick[]; omitted: Omitted[] } {
  const [low, high] = scale.range;
  const asValue = entry.quantity === "volume" ? volumeOf : (radius: number) => radius;
  const values = entry.ticks ?? (high > low ? [asValue(low), asValue(high)] : [asValue(low)]);
  const unit = entry.quantity === "volume" ? "Å^3" : "Å";
  const omitted: Omitted[] = [];
  const kept = values.filter((value) => {
    const radius = entry.quantity === "volume" ? radiusOf(value) : value;
    const inside = radius >= low - 1e-9 && radius <= high + 1e-9;
    if (!inside) omitted.push({ kind: "cavities", reason: `tick ${value} ${unit} is outside the scale, ${low.toFixed(2)} to ${high.toFixed(2)} Å of free radius` });
    return inside;
  });
  const texts = tickTexts(kept, entry.quantity === "volume" ? 0 : 2);
  return {
    ticks: kept.map((value, index) => {
      const radius = entry.quantity === "volume" ? radiusOf(value) : value;
      return { value, radius, along: scale.position(radius), text: texts[index] };
    }),
    omitted,
  };
}

/** The colour bar with its ticks and labels, its title above. */
export function colorBar(entry: CavityLegendEntry, scale: PaintScale, opacity: number, pen: Pen): { block: Block; omitted: Omitted[] } {
  const { ticks, omitted } = ticksOf(entry, scale);
  const { length, thickness, size } = entry;
  const reach = 0.3 * size;
  const row = entry.layout === "row";
  // A tick beside a number in a column reads as its minus sign unless they stand apart.
  const space = (row ? 0.15 : 0.4) * size;
  const labels = ticks.map((tick) => ({ tick, runs: plain(tick.text), width: pen.measure(plain(tick.text), size).width }));
  // The bar's corner at (0, 0); every label's box against it, then the whole shifted to start at (0, 0).
  const boxes = labels.map(({ tick, width }) =>
    row
      ? { left: tick.along * length - width / 2, top: thickness + reach + space, width, height: (ASCENT + DESCENT) * size }
      : { left: thickness + reach + space, top: (1 - tick.along) * length - (ASCENT - MIDDLE) * size, width, height: (ASCENT + DESCENT) * size });
  const left = Math.min(0, ...boxes.map((box) => box.left));
  const top = Math.min(0, ...boxes.map((box) => box.top));
  const right = Math.max(row ? length : thickness, ...boxes.map((box) => box.left + box.width));
  const bottom = Math.max(row ? thickness : length, ...boxes.map((box) => box.top + box.height));
  const [from, to] = scale.window;
  const bar: Block = {
    width: right - left,
    height: bottom - top,
    draw(painter, x0, y0, pixels) {
      const x = x0 - left * pixels;
      const y = y0 - top * pixels;
      const [w, h] = row ? [length, thickness] : [thickness, length];
      const gradient = row
        ? painter.createLinearGradient(x, 0, x + length * pixels, 0)
        : painter.createLinearGradient(0, y + length * pixels, 0, y);
      for (let step = 0; step <= 32; step += 1) gradient.addColorStop(step / 32, scaleColor(scale.scale, from + (step / 32) * (to - from)));
      painter.save();
      painter.globalAlpha = opacity;
      painter.fillStyle = gradient;
      painter.fillRect(x, y, w * pixels, h * pixels);
      painter.globalAlpha = 1;
      painter.strokeStyle = pen.ink;
      painter.lineWidth = Math.max(0.75, size / 12) * pixels;
      painter.beginPath();
      for (const { tick } of labels) {
        if (row) {
          const at = x + tick.along * length * pixels;
          painter.moveTo(at, y + thickness * pixels);
          painter.lineTo(at, y + (thickness + reach) * pixels);
        } else {
          const at = y + (1 - tick.along) * length * pixels;
          painter.moveTo(x + thickness * pixels, at);
          painter.lineTo(x + (thickness + reach) * pixels, at);
        }
      }
      painter.stroke();
      painter.restore();
      labels.forEach(({ runs }, index) => {
        const box = boxes[index];
        pen.write(painter, runs, { left: x + box.left * pixels, baseline: y + (box.top + ASCENT * size) * pixels, size: size * pixels, color: pen.ink });
      });
    },
    placed: (x0, y0) => [{
      kind: "bar",
      left: x0,
      top: y0,
      width: right - left,
      height: bottom - top,
      bar: { left: x0 - left, top: y0 - top, width: row ? length : thickness, height: row ? thickness : length },
      opacity,
      ends: [scaleColor(scale.scale, from), scaleColor(scale.scale, to)],
      ticks: labels.map(({ tick }) => ({
        ...tick,
        at: row ? [x0 - left + tick.along * length, y0 - top + thickness] : [x0 - left + thickness, y0 - top + (1 - tick.along) * length],
      })),
    }],
  };
  return { block: titled(entry.title ?? defaultTitle(entry.quantity), bar, size, pen), omitted };
}

/** One swatch per family under group colouring, its free radius or volume beside its name, in the families' order. */
export function families(entry: CavityLegendEntry, cavities: readonly CavityDocument[], opacity: number, pen: Pen): Block {
  const byFamily = new Map<string, CavityDocument[]>();
  for (const cavity of cavities) {
    const family = cavity.group || cavity.label;
    byFamily.set(family, [...(byFamily.get(family) ?? []), cavity]);
  }
  const named = [...byFamily.keys()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sizes = named.map((family) => {
    const members = byFamily.get(family)!;
    const radius = members.reduce((sum, cavity) => sum + cavity.radius, 0) / members.length;
    return entry.quantity === "volume" ? volumeOf(radius) : radius;
  });
  const texts = tickTexts(sizes, entry.quantity === "volume" ? 0 : 2);
  const unit = (text: string): LabelRun[] =>
    entry.quantity === "volume" ? [...plain(`${text} Å`), superscript("3")] : plain(`${text} Å`);
  const block = swatches(
    named.map((family, index) => ({
      key: family,
      color: byFamily.get(family)![0].color,
      runs: [...plain(`${family}  `), ...unit(texts[index])],
      glyph: "disc" as const,
      opacity,
    })),
    { layout: entry.layout, size: entry.size },
    pen,
  );
  return titled(entry.title ?? [], block, entry.size, pen);
}
