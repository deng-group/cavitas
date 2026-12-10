import { haloOf, PRINTED, type LabelMark, type LabelRun, type LabelSpec, type Measured } from "./labels";
import type { Point } from "./label-geometry";

/**
 * Text labels measured and inked onto a captured picture.
 *
 * One face, the picture's own (the one its title and legend are set in), at
 * regular weight; a run of math is italic or bold as Python read it. Every
 * glyph is drawn over a halo in the picture's ground colour, 0.08 em beyond
 * its outline, so it reads over whatever atom it crosses; every halo of a
 * label is laid before any of its ink, so no run's halo bites into its
 * neighbour. A leader is a plain line, 0.75 px at 12 px type, with a halo of
 * its own; a callout's to a bare point ends on a dot 2 px across at 12 px.
 *
 * A text with a `\n` is set in lines, each centred across the widest, one
 * line under the next at 1.2 em or further where a script reaches (`layoutLines`).
 */

/** Where a label's main text sits, in em: the top of its tallest letters above the baseline, and its descenders below. */
const ASCENT = 0.78;
const DESCENT = 0.24;
/** The middle of the main text above the baseline, in em: where a side label is centred on its group. */
const MIDDLE = 0.36;
const LEADER = 0.75 / 12;
/** The radius of the dot at a bare point a callout names, in em. */
const POINTER = 2 / 12;
/** The distance from one line's baseline to the next, in em, unless their scripts need more. */
const PITCH = 1.2;

export const fontOf = (run: LabelRun, size: number, face: string, weight: number): string =>
  `${run.italic ? "italic " : ""}${run.bold ? Math.max(600, weight + 200) : weight} ${size * run.scale}px ${face}`;

/** Runs of text at `size` measured in CSS pixels: their width, and how far they reach above and below the baseline. */
export function measureRuns(
  runs: readonly LabelRun[],
  size: number,
  face: string,
  painter: CanvasRenderingContext2D,
  weight = 400,
): { width: number; above: number; below: number } {
  let width = 0;
  let above = ASCENT * size;
  let below = DESCENT * size;
  for (const run of runs) {
    painter.font = fontOf(run, size, face, weight);
    width += painter.measureText(run.text).width;
    above = Math.max(above, (run.rise + ASCENT * run.scale) * size);
    below = Math.max(below, (DESCENT * run.scale - run.rise) * size);
  }
  return { width, above, below };
}

/** The runs of a text split into its lines, in order: a text with no `\n` is one line. */
export function linesOf(runs: readonly LabelRun[]): LabelRun[][] {
  const lines: LabelRun[][] = [[]];
  for (const run of runs) {
    const line = run.line ?? 0;
    while (lines.length <= line) lines.push([]);
    lines[line].push(run);
  }
  return lines;
}

/** How far runs at `size` reach above and below their baseline, CSS pixels. */
function reachOf(runs: readonly LabelRun[], size: number): { above: number; below: number } {
  let above = ASCENT * size;
  let below = DESCENT * size;
  for (const run of runs) {
    above = Math.max(above, (run.rise + ASCENT * run.scale) * size);
    below = Math.max(below, (DESCENT * run.scale - run.rise) * size);
  }
  return { above, below };
}

/** One line of a text block: its runs, its width, and its baseline from the block's top. */
export interface LaidLine {
  runs: LabelRun[];
  width: number;
  baseline: number;
}

/**
 * A text set at `size` in its lines, each to be centred across the widest: the block's width and height, the first
 * line's baseline, and its middle (halfway between the middles of the first and last lines' main text), all from its
 * top in CSS pixels. `widthOf` is one line's width at `size`. A one-line text's block is its own box.
 */
export function layoutLines(runs: readonly LabelRun[], size: number, widthOf: (line: readonly LabelRun[]) => number):
  { lines: LaidLine[]; width: number; height: number; baseline: number; middle: number } {
  const lines: LaidLine[] = [];
  let baseline = 0;
  let below = 0;
  for (const line of linesOf(runs)) {
    const reach = reachOf(line, size);
    baseline = lines.length ? baseline + Math.max(PITCH * size, below + reach.above) : reach.above;
    below = reach.below;
    lines.push({ runs: line, width: widthOf(line), baseline });
  }
  const first = lines[0].baseline;
  return {
    lines,
    width: Math.max(...lines.map((line) => line.width)),
    height: baseline + below,
    baseline: first,
    middle: (first + baseline) / 2 - MIDDLE * size,
  };
}

/** A label's text box in CSS pixels, with its baseline and the middle of its main text from the top. */
export function measureLabel(spec: LabelSpec, face: string, painter: CanvasRenderingContext2D): Measured & { baseline: number } {
  const weight = spec.cavity ? PRINTED.weight : 400;
  const { width, height, baseline, middle } = layoutLines(spec.runs, spec.size, (line) => measureRuns(line, spec.size, face, painter, weight).width);
  return { width, height, baseline, middle };
}

/**
 * Runs inked from `left` along `baseline` (the first line's), in picture pixels, over a halo of `halo` em in
 * `ground` (none when `ground` is null): every halo laid before any ink, so no run's halo bites into its neighbour.
 * Each line of a text in lines is centred across the widest.
 */
export function inkRuns(
  painter: CanvasRenderingContext2D,
  runs: readonly LabelRun[],
  { left, baseline, size, face, weight = 400, color, ground, halo }: {
    left: number; baseline: number; size: number; face: string; weight?: number; color: string; ground: string | null; halo: number;
  },
): void {
  const widthOf = (line: readonly LabelRun[]) => line.reduce((sum, run) => {
    painter.font = fontOf(run, size, face, weight);
    return sum + painter.measureText(run.text).width;
  }, 0);
  const block = layoutLines(runs, size, widthOf);
  const placed = (draw: (run: LabelRun, x: number, y: number) => void) => {
    for (const line of block.lines) {
      let x = left + (block.width - line.width) / 2;
      const y = baseline + line.baseline - block.baseline;
      for (const run of line.runs) {
        painter.font = fontOf(run, size, face, weight);
        draw(run, x, y - run.rise * size);
        x += painter.measureText(run.text).width;
      }
    }
  };
  painter.save();
  painter.lineJoin = "round";
  painter.textBaseline = "alphabetic";
  if (ground && halo > 0) {
    painter.strokeStyle = ground;
    painter.lineWidth = 2 * halo * size;
    placed((run, x, y) => painter.strokeText(run.text, x, y));
  }
  painter.fillStyle = color;
  placed((run, x, y) => painter.fillText(run.text, x, y));
  painter.restore();
}

/** Ink every label onto `painter`, whose canvas holds `pixels` picture pixels per CSS pixel. */
export function paintLabels(
  painter: CanvasRenderingContext2D,
  labels: readonly LabelMark[],
  { pixels, ink, ground, face }: { pixels: number; ink: string; ground: string; face: string },
): void {
  for (const label of labels) {
    const color = label.color ?? ink;
    const size = label.spec.size;
    const halo = haloOf(label.spec);
    const behind = groundOf(label.spec, ground);
    if (label.leader) paintLeader(painter, label.leader, label.pointer, { pixels, size, color, ground: behind, halo });
    inkRuns(painter, label.spec.runs, {
      left: label.box.left * pixels,
      baseline: (label.box.top + label.baseline) * pixels,
      size: size * pixels,
      face,
      weight: label.spec.cavity ? PRINTED.weight : 400,
      color,
      ground: behind,
      halo,
    });
  }
}

/**
 * A leader in `color`, `LEADER` em wide at type `size`, over a border in `ground` reaching `halo` em beyond it (none when
 * `ground` is null), and the dot at `pointer` when it names a bare point.
 */
export function paintLeader(
  painter: CanvasRenderingContext2D,
  [[x0, y0], [x1, y1]]: [Point, Point],
  pointer: Point | null,
  { pixels, size, color, ground, halo }: { pixels: number; size: number; color: string; ground: string | null; halo: number },
): void {
  const line = new Path2D();
  line.moveTo(x0 * pixels, y0 * pixels);
  line.lineTo(x1 * pixels, y1 * pixels);
  const dot = new Path2D();
  if (pointer) dot.arc(pointer[0] * pixels, pointer[1] * pixels, POINTER * size * pixels, 0, 2 * Math.PI);
  const width = LEADER * size * pixels;
  const border = 2 * halo * size * pixels;
  painter.save();
  painter.lineJoin = "round";
  painter.lineCap = "round";
  if (ground) {
    painter.strokeStyle = ground;
    painter.lineWidth = width + border;
    painter.stroke(line);
    if (pointer) {
      painter.lineWidth = border;
      painter.stroke(dot);
    }
  }
  painter.strokeStyle = color;
  painter.lineWidth = width;
  painter.stroke(line);
  if (pointer) {
    painter.fillStyle = color;
    painter.fill(dot);
  }
  painter.restore();
}

/** The colour of a label's border: its own `halo`, or else white on a cavity's text and the picture's ground on the rest; null for none. */
export function groundOf(spec: LabelSpec, ground: string): string | null {
  if (spec.halo !== undefined) return spec.halo;
  return spec.cavity ? PRINTED.ground : ground;
}
