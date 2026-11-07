import type { Ball, Lens } from "./arrows";
import { PRINTED, type LabelRun } from "./labels";
import { inkRuns, layoutLines, linesOf } from "./label-paint";

/**
 * Text printed on atoms -- a site index, a letter, a symbol -- and where each
 * stands, how large, in what ink.
 *
 * What stands behind a character is not known in advance: an atom of any
 * colour, a bond, an arrow, the ground, or several at once, and an atom
 * covered by another is printed all the same. So every character gets the one
 * scheme that reads on all of them: near-black ink inside a white border. Text
 * is centred on its atom's drawn copy in the central cell, at weight 600; the
 * texts of one spec share one size, the largest that fits every chosen atom
 * within `SMALLEST` and `LARGEST` px unless the spec gives one. An atom that
 * carries a motion dot or cross has the symbol on it, so its text stands just
 * outside the symbol's ring at the lower right, like an index. Printed last,
 * over the arrows and labels.
 */

/** One `atom_text=` entry as Python resolved it: a site and what is printed on it, pairwise. */
export interface AtomTextSpec {
  sites: number[];
  texts: string[];
  runs: LabelRun[][];
  /** Type size in CSS pixels, or null to fit the atoms. */
  size: number | null;
  /** CSS colour of the ink, or null for near-black. */
  color: string | null;
  /** The border's colour: absent for white, null for none. */
  halo?: string | null;
  /** How far the border reaches beyond the glyphs, CSS pixels; absent or null for 0.16 em. */
  haloWidth?: number | null;
}

/** How a printed text is bordered: the border's colour (null for none) and its reach beyond the glyphs in em. */
export interface Bordered {
  halo: string | null;
  haloEm: number;
}

/** The border a spec of printed text asks for, at `size` px: white 0.16 em unless it gives its own. */
export function borderOf(spec: { halo?: string | null; haloWidth?: number | null }, size: number): Bordered {
  const halo = spec.halo === undefined ? PRINTED.ground : spec.halo;
  return { halo, haloEm: halo === null ? 0 : spec.haloWidth ? spec.haloWidth / size : PRINTED.halo };
}

export interface AtomTextMark extends Bordered {
  site: number;
  text: string;
  runs: LabelRun[];
  /** The text's centre on screen, CSS pixels. */
  at: [number, number];
  size: number;
  color: string;
  /** Whether it stands beside its atom's dot or cross rather than on the atom. */
  beside: boolean;
}

export interface Unprinted {
  site: number;
  reason: string;
}

export interface AtomTextInput {
  specs: readonly AtomTextSpec[];
  home: ReadonlyMap<number, Ball>;
  lens: Lens;
  /** Width of runs at 1 px type, CSS pixels. */
  widthOf(runs: readonly LabelRun[]): number;
  /** The dots and crosses standing on atoms, by site: their centre and ring radius on screen. */
  symbols: ReadonlyMap<number, { at: [number, number]; ring: number }>;
}

const LARGEST = 12;
const SMALLEST = 7;
/** How much of an atom's diameter a text may take across, and of its radius in height. */
const ACROSS = 1.6;
const TALL = 1.3;
const BORDER = PRINTED.halo;
export const INK = "#111111";
/** The middle of digits and capitals above the baseline, in em. */
const MIDDLE = 0.36;

export function planAtomText(input: AtomTextInput): { texts: AtomTextMark[]; omitted: Unprinted[] } {
  const texts: AtomTextMark[] = [];
  const omitted: Unprinted[] = [];
  for (const spec of input.specs) {
    const shown: { site: number; text: string; runs: LabelRun[]; at: [number, number]; radius: number }[] = [];
    spec.sites.forEach((site, index) => {
      const ball = input.home.get(site);
      if (!ball) {
        omitted.push({ site, reason: "not drawn in the central cell in front of the camera" });
        return;
      }
      shown.push({ site, text: spec.texts[index], runs: spec.runs[index], at: input.lens.screen(ball.at), radius: ball.radius / input.lens.perPixel(ball.at) });
    });
    const size = spec.size ?? fittedSize(shown, input.widthOf);
    for (const one of shown) {
      const symbol = input.symbols.get(one.site);
      const half = (input.widthOf(one.runs) * size) / 2;
      const border = borderOf(spec, size);
      const corner = symbol ? symbol.ring * Math.SQRT1_2 + border.haloEm * size : 0;
      const at: [number, number] = symbol ? [symbol.at[0] + corner + half, symbol.at[1] + corner + MIDDLE * size] : one.at;
      texts.push({ site: one.site, text: one.text, runs: one.runs, at, size, color: spec.color ?? INK, beside: !!symbol, ...border });
    }
  }
  return { texts, omitted };
}

/**
 * The largest size, within `SMALLEST` and `LARGEST` px, at which every text fits the circle it stands on (`radius` in
 * CSS pixels); `widthOf` is a text's widest line at 1 px type, and a text in lines shares the height among them.
 */
export function fittedSize(shown: readonly { runs: readonly LabelRun[]; radius: number }[], widthOf: (runs: readonly LabelRun[]) => number): number {
  const fitted = shown.reduce((size, one) => Math.min(size, (ACROSS * one.radius) / Math.max(1e-6, widthOf(one.runs)),
    (TALL * one.radius) / linesOf(one.runs).length), LARGEST);
  return Math.max(SMALLEST, fitted);
}

/**
 * Ink every text, centred where it stands, onto `painter` at `pixels` picture pixels per CSS pixel: a text in lines
 * has the middle of its block there, each line centred across the widest. `widthOf` is one line's width at 1 px type.
 */
export function paintAtomText(
  painter: CanvasRenderingContext2D,
  texts: readonly (Pick<AtomTextMark, "runs" | "at" | "size" | "color"> & Partial<Bordered>)[],
  { pixels, face, widthOf, weight = PRINTED.weight }: { pixels: number; face: string; widthOf(runs: readonly LabelRun[]): number; weight?: number },
): void {
  for (const mark of texts) {
    const size = mark.size * pixels;
    const block = layoutLines(mark.runs, size, (line) => widthOf(line) * size);
    inkRuns(painter, mark.runs, {
      left: mark.at[0] * pixels - block.width / 2,
      baseline: mark.at[1] * pixels - block.middle + block.baseline,
      size,
      face,
      weight,
      color: mark.color,
      ground: mark.halo === undefined ? PRINTED.ground : mark.halo,
      halo: mark.haloEm ?? BORDER,
    });
  }
}
