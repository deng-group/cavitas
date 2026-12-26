import { scaleColor, type ColorScale, type ColorWindow } from "./colormaps";
import type { LabelRun } from "../viewer/labels";
import { ASCENT, DESCENT, MIDDLE, plain, titled, type Block, type Pen } from "../viewer/legend/blocks";
export { swatches } from "../viewer/legend/swatches";
export type { Swatch } from "../viewer/legend/swatches";

export function tickTexts(values: readonly number[], least: number): string[] {
  for (let decimals = least; decimals < least + 3; decimals += 1) {
    const texts = values.map((value) => value.toFixed(decimals));
    if (new Set(texts).size === new Set(values).size) return texts;
  }
  return values.map((value) => value.toFixed(least + 3));
}

/** A legend receives the same map window and normalized tick positions as the elements. */
export interface ColorBarEntry {
  layout: "row" | "column";
  length: number;
  thickness: number;
  size: number;
  title: LabelRun[] | null;
}
export interface LegendTick { value: number; along: number; text: string }
export function colorBar(entry: ColorBarEntry, scale: { scale: ColorScale; window: ColorWindow },
  ticks: readonly LegendTick[], opacity: number, pen: Pen): Block {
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
  return titled(entry.title ?? [], bar, size, pen);
}
