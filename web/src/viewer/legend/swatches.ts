import type { LabelRun } from "../labels";
import { MIDDLE, arrange, type Block, type Flow, type Pen } from "./blocks";

/**
 * A key of colours: a glyph and its words for each entry, in a row or a column.
 * The atoms by element, the cavity families, and the outlined parts are each one.
 */

export interface Swatch {
  /** What the entry is: an element symbol, a family, a part's name. */
  key: string;
  color: string;
  runs: readonly LabelRun[];
  /** A filled disc, as an atom or a marker is seen; a ring, as a part's outline is; a short line, solid or dashed, as a line shape is. */
  glyph: "disc" | "ring" | "solid" | "dashed";
  /** How opaque the glyph is drawn, 1 for an atom, the markers' own opacity for a cavity. */
  opacity: number;
  /** The glyph's own width, CSS pixels; absent for the key's usual 0.9 em. */
  diameter?: number;
}

/** The glyph's width against the type size. */
const GLYPH = 0.9;
/** A line glyph's length, its stroke, and a dash and the gap after it, against the type size. */
const LINE = 2;
const STROKE = 0.16;
const DASH = 0.32;
const GAP = 0.22;

const lineGlyph = (entry: Swatch) => entry.glyph === "solid" || entry.glyph === "dashed";
const glyphWidth = (entry: Swatch, size: number) => entry.diameter ?? (lineGlyph(entry) ? LINE : GLYPH) * size;

export function swatches(
  entries: readonly Swatch[],
  { layout, size, width }: { layout: Flow; size: number; width?: number | null },
  pen: Pen,
): Block {
  // Every glyph stands centred in one column as wide as the widest, so the words line up.
  const diameter = Math.max(0, ...entries.map((entry) => glyphWidth(entry, size)));
  const row = Math.max(1.4 * size, diameter + 0.2 * size);
  const blocks = entries.map((entry) => swatch(entry, diameter, row, size, pen));
  return arrange(blocks, layout, { gap: layout === "column" ? 0 : 1.1 * size, lineGap: 0, width: width ?? Infinity });
}

function swatch(entry: Swatch, diameter: number, row: number, size: number, pen: Pen): Block {
  const words = pen.measure(entry.runs, size);
  const space = 0.45 * size;
  const width = diameter + space + words.width;
  // The words' middle stands level with the glyph's centre.
  const baseline = row / 2 + MIDDLE * size;
  return {
    width,
    height: row,
    draw(painter, left, top, pixels) {
      const radius = (glyphWidth(entry, size) / 2) * pixels;
      const x = left + (diameter / 2) * pixels;
      const y = top + (row / 2) * pixels;
      painter.save();
      painter.globalAlpha = entry.opacity;
      painter.beginPath();
      if (lineGlyph(entry)) {
        // Laid from the left end, dashes and gaps stretched alike so the line also ends on a dash.
        painter.moveTo(x - radius, y);
        painter.lineTo(x + radius, y);
        painter.strokeStyle = entry.color;
        painter.lineWidth = STROKE * size * pixels;
        painter.lineCap = "butt";
        if (entry.glyph === "dashed") {
          const count = Math.max(1, Math.round((2 * radius / (size * pixels) + GAP) / (DASH + GAP)));
          const stretch = (2 * radius) / ((count * DASH + (count - 1) * GAP) * size * pixels);
          painter.setLineDash([DASH * size * pixels * stretch, GAP * size * pixels * stretch]);
        }
        painter.stroke();
      } else if (entry.glyph === "disc") {
        painter.arc(x, y, radius, 0, 2 * Math.PI);
        painter.fillStyle = entry.color;
        painter.fill();
        // A rim in the ink at a third, so a white hydrogen still has an edge on a white page.
        painter.globalAlpha = Math.min(1, entry.opacity) * 0.35;
        painter.strokeStyle = pen.ink;
        painter.lineWidth = Math.max(0.75, size / 16) * pixels;
        painter.stroke();
      } else {
        // A part's edge is in ångström, which a key has no scale for, so the ring is a fifth of the type.
        const line = 0.2 * size * pixels;
        painter.arc(x, y, radius - line / 2, 0, 2 * Math.PI);
        painter.strokeStyle = entry.color;
        painter.lineWidth = line;
        painter.stroke();
      }
      painter.restore();
      pen.write(painter, entry.runs, { left: left + (diameter + space) * pixels, baseline: top + baseline * pixels, size: size * pixels, color: pen.ink });
    },
    placed: (left, top) => [{
      kind: "swatch",
      key: entry.key,
      glyph: entry.glyph,
      color: entry.color,
      opacity: entry.opacity,
      text: entry.runs.map((run) => run.text).join(""),
      centre: [left + diameter / 2, top + row / 2],
      left,
      top,
      width,
      height: row,
    }],
  };
}
