import type { ArrowMark } from "./arrows";
import { arrowReach, paintArrows } from "./arrow-paint";

/**
 * What the marks on a picture mean, set beside or inside the drawn structure.
 *
 * One row for each kind of mark the picture inks -- an arrow, a dot, a cross --
 * in that order, its glyph drawn by the painter the marks are drawn by, in the
 * first such mark's colour, style and size, so the legend shows exactly what the
 * picture shows. A kind the picture does not ink gets no row, unless `kinds`
 * names it: then its glyph borrows the first inked mark's colour, style and size,
 * so pictures that ink different kinds can carry one legend.
 */

export type LegendCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type MarkKind = ArrowMark["kind"];

/** `arrow_legend=` as Python resolved it. */
export interface ArrowLegendDocument {
  corner: LegendCorner;
  /** Inside the drawn structure's box, at its corner, outside it, beside that corner, or alone: the picture is the legend. */
  place: "inside" | "outside" | "alone";
  /** Its rows stacked ("column") or set side by side on one line ("row"). */
  layout: "column" | "row";
  /** CSS pixels between the legend and the structure's box. */
  gap: number;
  /** Type size in CSS pixels. */
  size: number;
  labels: Record<MarkKind, string>;
  /** "inked": a row per kind the picture inks; or the kinds to list whatever it inks. */
  kinds: "inked" | MarkKind[];
}

/** A legend measured, ready to be stood somewhere and drawn. */
export interface LegendInk {
  corner: LegendCorner;
  place: "inside" | "outside" | "alone";
  gap: number;
  /** In CSS pixels. */
  width: number;
  height: number;
  kinds: MarkKind[];
  /** Draw it with its top-left corner at (`left`, `top`) picture pixels. */
  draw(painter: CanvasRenderingContext2D, left: number, top: number, pixels: number): void;
}

const ORDER: MarkKind[] = ["arrow", "toward", "away"];
const LINE = 1.5;

export function legendInk(
  marks: readonly ArrowMark[],
  legend: ArrowLegendDocument,
  { ink, ground, face }: { ink: string; ground: string; face: string },
): LegendInk | null {
  const asked = legend.kinds === "inked" ? null : legend.kinds;
  const shown = ORDER.flatMap((kind) => {
    const first = marks.find((mark) => mark.kind === kind);
    if (first) return asked && !asked.includes(kind) ? [] : [{ kind, first }];
    return asked?.includes(kind) && marks.length ? [{ kind, first: borrowed(marks[0], kind) }] : [];
  });
  if (!shown.length) return null;
  const font = (pixels: number) => `${legend.size * pixels}px ${face}`;
  const measure = window.document.createElement("canvas").getContext("2d")!;
  measure.font = font(1);
  // An arrow's glyph is 16 to 40 CSS pixels long at the default 12 px type, and keeps that share of the type at any size,
  // so a legend whose words are set large for a dense picture does not show a dot for an arrow.
  const em = legend.size / 12;
  const glyphs = shown.map(({ kind, first }) =>
    kind === "arrow"
      ? { width: Math.min(40 * em, Math.max(16 * em, Math.hypot(first.head[0] - first.tail[0], first.head[1] - first.tail[1]))), height: 2 * arrowReach(first.spec.size) }
      : { width: 2 * first.ring, height: 2 * first.ring },
  );
  const glyphWidth = Math.max(...glyphs.map((glyph) => glyph.width)) + 6;
  const row = Math.max(LINE * legend.size, ...glyphs.map((glyph) => glyph.height + 6));
  const words = 0.6 * legend.size;
  const texts = shown.map(({ kind }) => measure.measureText(legend.labels[kind]).width);
  const inRow = legend.layout === "row";
  const spacing = 1.6 * legend.size;
  // In a row each entry is as wide as its own words and they stand `spacing` apart; in a column all share the widest.
  const lefts = texts.map((_, index) =>
    inRow ? texts.slice(0, index).reduce((sum, text) => sum + glyphWidth + words + text + spacing, 0) : 0);
  const width = inRow ? lefts[lefts.length - 1] + glyphWidth + words + texts[texts.length - 1]
    : glyphWidth + words + Math.max(...texts);
  return {
    corner: legend.corner,
    place: legend.place,
    gap: legend.gap,
    width,
    height: inRow ? row : row * shown.length,
    kinds: shown.map(({ kind }) => kind),
    draw(painter, left, top, pixels) {
      shown.forEach(({ kind, first }, index) => {
        const middle = top / pixels + row * ((inRow ? 0 : index) + 0.5);
        const start = left / pixels + lefts[index];
        const centre = start + glyphWidth / 2;
        const half = glyphs[index].width / 2;
        const glyph: ArrowMark = {
          ...first,
          sites: [],
          tail: kind === "arrow" ? [centre - half, middle] : [centre, middle],
          head: kind === "arrow" ? [centre + half, middle] : [centre, middle],
          taper: [1, 1],
          bordered: false,
          hidden: [],
        };
        paintArrows(painter, [glyph], { pixels, ink, ground });
        painter.save();
        painter.font = font(pixels);
        painter.textBaseline = "middle";
        painter.lineJoin = "round";
        painter.strokeStyle = ground;
        painter.lineWidth = 0.25 * legend.size * pixels;
        const x = (start + glyphWidth + words) * pixels;
        painter.strokeText(legend.labels[kind], x, middle * pixels);
        painter.fillStyle = ink;
        painter.fillText(legend.labels[kind], x, middle * pixels);
        painter.restore();
      });
    },
  };
}

/** A glyph of `kind` in `mark`'s colour, style and size, for a kind the picture does not ink; a dot or cross
 * borrowed from an arrow takes a ring as tall as the arrow's head. */
function borrowed(mark: ArrowMark, kind: MarkKind): ArrowMark {
  const ring = mark.kind === "arrow" ? arrowReach(mark.spec.size) : mark.ring;
  return { ...mark, kind, ring, tail: mark.tail, head: kind === "arrow" ? mark.tail : mark.head };
}

/**
 * Where the legend's top-left corner stands, in picture pixels, against the
 * drawn structure's box `drawn`: inside it at the corner, `gap` in from both
 * edges, or outside it, `gap` beyond its left or right edge and level with its
 * top or bottom.
 */
export function legendCorner(
  legend: Pick<LegendInk, "corner" | "place" | "gap" | "width" | "height">,
  drawn: { left: number; top: number; right: number; bottom: number },
  pixels: number,
): [number, number] {
  const width = legend.width * pixels;
  const height = legend.height * pixels;
  const gap = legend.gap * pixels;
  const left = legend.corner.endsWith("left");
  const top = legend.corner.startsWith("top");
  if (legend.place === "inside") {
    return [left ? drawn.left + gap : drawn.right + 1 - gap - width, top ? drawn.top + gap : drawn.bottom + 1 - gap - height];
  }
  return [left ? drawn.left - gap - width : drawn.right + 1 + gap, top ? drawn.top : drawn.bottom + 1 - height];
}
