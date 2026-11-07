import type { LabelRun } from "../labels";

/**
 * The pieces a legend picture is built from: a block of text, a box round a
 * block, and blocks stacked in a row or a column.
 *
 * Every length is in CSS pixels of the page; `draw` is given picture pixels per
 * CSS pixel, as the arrow legend's is. Measuring is handed in, so the layout is
 * arithmetic a test can run without a canvas.
 */

export type Align = "start" | "center" | "end";

/** `box=` as Python resolved it: a panel behind a legend, `null` fill or border for none. */
export interface LegendBox {
  /** A CSS colour, "ground" for the picture's background, or null. */
  fill: string | null;
  /** A CSS colour, "ink" for the text's, or null. */
  border: string | null;
  /** The border's width. */
  width: number;
  /** Space between the border and what it holds. */
  padding: number;
  /** The corners' radius. */
  radius: number;
}

/** What a block is drawn with: the picture's ink, ground and face, and how runs measure in that face. */
export interface Pen {
  ink: string;
  ground: string;
  face: string;
  measure(runs: readonly LabelRun[], size: number): { width: number; above: number; below: number };
  /** Ink `runs` from `left` along `baseline`, both in picture pixels, at `size` picture pixels. */
  write(painter: CanvasRenderingContext2D, runs: readonly LabelRun[], at: { left: number; baseline: number; size: number; color: string }): void;
}

/** What a piece of a legend reports of itself once placed, in CSS pixels of the legend picture. */
export interface Placed {
  kind: string;
  left: number;
  top: number;
  width: number;
  height: number;
  [detail: string]: unknown;
}

/** A measured piece, ready to be stood with its top-left corner somewhere and drawn. */
export interface Block {
  width: number;
  height: number;
  draw(painter: CanvasRenderingContext2D, left: number, top: number, pixels: number): void;
  /** Where it and everything in it stand when its corner is at (`left`, `top`), in CSS pixels. */
  placed(left: number, top: number): Placed[];
}

/** Runs of plain text in one style. */
export const plain = (text: string): LabelRun[] => [{ text, italic: false, bold: false, scale: 1, rise: 0 }];

/** A superscript run, as Python's `label_runs` writes `^3`. */
export const superscript = (text: string): LabelRun => ({ text, italic: false, bold: false, scale: 0.7, rise: 0.42 });

/** Where a line's main text sits, in em: its ascent above the baseline and descent below, as `label-paint` sets labels. */
export const ASCENT = 0.78;
export const DESCENT = 0.24;
/** The middle of the main text above the baseline, in em. */
export const MIDDLE = 0.36;

/** One line of runs, its baseline as far down as its tallest run reaches. */
export function line(runs: readonly LabelRun[], size: number, pen: Pen, kind = "text"): Block {
  const { width, above, below } = pen.measure(runs, size);
  return {
    width,
    height: above + below,
    draw: (painter, left, top, pixels) =>
      pen.write(painter, runs, { left, baseline: top + above * pixels, size: size * pixels, color: pen.ink }),
    placed: (left, top) => [{ kind, left, top, width, height: above + below, text: runs.map((run) => run.text).join("") }],
  };
}

/** Lines of text one under another 0.25 em apart, set to one side or centred; or side by side 1 em apart, or wrapped. */
export function lines(rows: readonly (readonly LabelRun[])[], size: number, align: Align, pen: Pen, flow: Flow = "column", width = Infinity): Block {
  const blocks = rows.map((runs) => line(runs, size, pen));
  return flow === "column"
    ? stack(blocks, "column", 0.25 * size, align, "text")
    : arrange(blocks, flow, { gap: size, lineGap: 0.25 * size, width }, "text");
}

/** A title over a block, `0.35` em above it, both set to the start. */
export function titled(title: readonly LabelRun[] | null, body: Block, size: number, pen: Pen): Block {
  return title?.length ? stack([line(title, size, pen, "title"), body], "column", 0.35 * size, "start", null) : body;
}

/**
 * Blocks side by side (`row`) or one under another (`column`), `gap` apart,
 * aligned across the other direction. `kind` names the whole when it reports
 * itself; null reports only its parts.
 */
export function stack(blocks: readonly Block[], layout: "row" | "column", gap: number, align: Align, kind: string | null): Block {
  const across = layout === "row";
  const along = (block: Block) => (across ? block.width : block.height);
  const thick = (block: Block) => (across ? block.height : block.width);
  const depth = Math.max(0, ...blocks.map(thick));
  const starts = blocks.map((_, index) => blocks.slice(0, index).reduce((sum, block) => sum + along(block) + gap, 0));
  const length = blocks.length ? starts[starts.length - 1] + along(blocks[blocks.length - 1]) : 0;
  const offset = (block: Block) => (align === "start" ? 0 : align === "center" ? (depth - thick(block)) / 2 : depth - thick(block));
  const corner = (index: number): [number, number] =>
    across ? [starts[index], offset(blocks[index])] : [offset(blocks[index]), starts[index]];
  const width = across ? length : depth;
  const height = across ? depth : length;
  return {
    width,
    height,
    draw(painter, left, top, pixels) {
      blocks.forEach((block, index) => {
        const [x, y] = corner(index);
        block.draw(painter, left + x * pixels, top + y * pixels, pixels);
      });
    },
    placed(left, top) {
      const parts = blocks.flatMap((block, index) => {
        const [x, y] = corner(index);
        return block.placed(left + x, top + y);
      });
      return kind ? [{ kind, left, top, width, height, parts }] : parts;
    },
  };
}

/** `block` inside `box`: padded, filled, bordered; `null` leaves it as it is. */
export function boxed(block: Block, box: LegendBox | null, pen: Pen): Block {
  if (!box) return block;
  const fill = box.fill === "ground" ? pen.ground : box.fill;
  const border = box.border === "ink" ? pen.ink : box.border;
  const inset = box.padding + (border ? box.width : 0);
  const width = block.width + 2 * inset;
  const height = block.height + 2 * inset;
  return {
    width,
    height,
    draw(painter, left, top, pixels) {
      const half = border ? (box.width * pixels) / 2 : 0;
      const outline = new Path2D();
      outline.roundRect(left + half, top + half, width * pixels - 2 * half, height * pixels - 2 * half, Math.max(0, box.radius * pixels - half));
      painter.save();
      if (fill) {
        painter.fillStyle = fill;
        painter.fill(outline);
      }
      if (border) {
        painter.strokeStyle = border;
        painter.lineWidth = box.width * pixels;
        painter.stroke(outline);
      }
      painter.restore();
      block.draw(painter, left + inset * pixels, top + inset * pixels, pixels);
    },
    placed: (left, top) => [{ kind: "box", left, top, width, height, parts: block.placed(left + inset, top + inset) }],
  };
}

/** How a set of blocks is laid out: one row, one column, or rows that break before `width`. */
export type Flow = "row" | "column" | "wrap";

/**
 * Blocks left to right, a new line started before one would pass `width`, the
 * lines `lineGap` apart and each block aligned across its line. A block wider
 * than `width` stands alone on its line.
 */
export function wrap(blocks: readonly Block[], width: number, gap: number, lineGap: number, align: Align, kind: string | null): Block {
  const lines: Block[][] = [];
  let used = 0;
  for (const block of blocks) {
    const line = lines[lines.length - 1];
    if (line && used + gap + block.width <= width + 1e-9) {
      line.push(block);
      used += gap + block.width;
    } else {
      lines.push([block]);
      used = block.width;
    }
  }
  return stack(lines.map((line) => stack(line, "row", gap, align, null)), "column", lineGap, "start", kind);
}

/** `blocks` in `flow`: `gap` apart along a line, `lineGap` between wrapped lines, `width` where a wrap breaks. */
export function arrange(
  blocks: readonly Block[],
  flow: Flow,
  { gap, lineGap = gap, width = Infinity, align = "start" as Align }: { gap: number; lineGap?: number; width?: number; align?: Align },
  kind: string | null = null,
): Block {
  return flow === "wrap" ? wrap(blocks, width, gap, lineGap, align, kind) : stack(blocks, flow, gap, align, kind);
}

/** Every distinct way `blocks` wrap: one break width per run of consecutive blocks, the widest first. */
export function wrapWidths(blocks: readonly Block[], gap: number): number[] {
  const widths = new Set<number>();
  for (let first = 0; first < blocks.length; first += 1) {
    let run = -gap;
    for (let last = first; last < blocks.length; last += 1) {
      run += gap + blocks[last].width;
      widths.add(run);
    }
  }
  return [...widths].sort((a, b) => b - a);
}
