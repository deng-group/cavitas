import type { SceneDocument, Settings } from "../../types";
import type { LabelRun } from "../labels";
import type { ArrowMark } from "../arrows";
import { legendInk, type ArrowLegendDocument } from "../arrow-legend";
import type { SceneLayer } from "../../engine/scene-layers";
import { elementColorValue } from "../../lib/colors";
import { readableInk } from "../../lib/color";
import { fontOf, inkRuns, measureRuns } from "../label-paint";
import { hillOrder } from "../../lib/summary";
import { drawStyleFor } from "../../lib/draw-style";
import { atomRadius } from "../drawn";
import { arrange, boxed, lines, plain, titled, wrapWidths, type Align, type Block, type Flow, type LegendBox, type Pen } from "./blocks";
import { swatches } from "./swatches";
import { sitesOf } from "../../document/sites";

/**
 * Python's `legend=`: a picture that is only a key, stacked from any of the
 * colours of a scene layer, the atoms by element, the outlined parts, the motion marks,
 * the labelled shapes and the caller's own lines, each in its own box or none, the whole in one.
 *
 * Every entry reads the colours the scene draws with — a scene layer's
 * own for what it draws, `elementColorValue` at the panel's saturation for the atoms, each
 * part's own edge — so the key and the picture cannot disagree.
 */

interface Boxed {
  size: number;
  box: LegendBox | null;
}

/** An entry's own layout: "auto" turns with the key's `layout: "auto"`, row or column, whichever fits. */
type Turnable = "row" | "column" | "auto";
type Orientation = "row" | "column";

export interface AtomLegendEntry extends Boxed {
  kind: "atoms";
  /** The elements to list in this order; null lists the structure's own, in Hill order. */
  elements: string[] | null;
  /** "drawn": each disc as wide as the scene draws the element, the largest 1.2 em; "equal": all 0.9 em. */
  sizes: "drawn" | "equal";
  labels: Record<string, LabelRun[]>;
  layout: Flow | "auto";
  /** Where a wrapped entry breaks, CSS pixels. */
  width: number | null;
  title: LabelRun[] | null;
}

export interface PartLegendEntry extends Boxed {
  kind: "parts";
  /** The parts to list in this order; null lists every part that has an outline. */
  parts: string[] | null;
  labels: Record<string, LabelRun[]>;
  layout: Flow | "auto";
  width: number | null;
  title: LabelRun[] | null;
}

export interface TextLegendEntry extends Boxed {
  kind: "text";
  lines: LabelRun[][];
  /** "column" stacks the lines, "row" sets them side by side, "wrap" breaks the row at `width`. */
  layout: Flow | "auto";
  width: number | null;
  align: Align;
}

/** One swatch for each label the scene's `shapes=` carry, as Python's `legend` resolved them. */
export interface ShapeLegendEntry extends Boxed {
  kind: "shapes";
  swatches: { key: string; runs: LabelRun[]; color: string; opacity: number; glyph: "disc" | "solid" | "dashed" }[];
  layout: Flow | "auto";
  width: number | null;
  title: LabelRun[] | null;
}

export interface ArrowsLegendEntry extends Boxed {
  kind: "arrows";
  layout: Turnable;
  legend: ArrowLegendDocument;
}

/** What a scene layer's colours mean, drawn by the layer that knows (`SceneLayer.legend`). */
export interface LayerLegendEntry extends Boxed {
  kind: string;
  layout: Flow | "auto";
}

/** What an entry leaves out, and why. */
export interface Omitted {
  kind: string;
  reason: string;
}

export type LegendEntry = OwnEntry | LayerLegendEntry;
const OWN_KINDS = ["atoms", "parts", "text", "arrows", "shapes"];
const isOwn = (entry: LegendEntry): entry is OwnEntry => OWN_KINDS.includes(entry.kind);

type OwnEntry =
  | AtomLegendEntry
  | PartLegendEntry
  | TextLegendEntry
  | ArrowsLegendEntry
  | ShapeLegendEntry;

/** `legend=` as Python resolved it. */
export interface LegendDocument {
  entries: LegendEntry[];
  /**
   * The entries in a row, a column, rows broken at `width`, or "auto": whichever of those, with every "auto" entry
   * turned to a row or a column, fits `fit` at the size asked, nearest its shape.
   */
  layout: Flow | "auto";
  width: number | null;
  /** The box "auto" fits, CSS pixels. */
  fit: [number, number] | null;
  /** CSS pixels between entries. */
  gap: number;
  align: Align;
  /** A box round the stack. */
  box: LegendBox | null;
}

/** How "auto" laid the key out, and whether it fits. */
export interface Fitted {
  box: [number, number];
  size: [number, number];
  fits: boolean;
  layout: Flow;
  width: number | null;
  entries: Orientation;
}

/** The legend measured, what it left out with why, and for "auto" how it was fitted. */
export interface PictureLegend {
  block: Block | null;
  omitted: Omitted[];
  fit?: Fitted;
}

export function pictureLegend(
  document: SceneDocument,
  settings: Settings,
  marks: readonly ArrowMark[],
  pen: Pen,
  layers: readonly SceneLayer[] = [],
): PictureLegend {
  const legend = document.legend!;
  const built = (turned: Orientation) => {
    const omitted: Omitted[] = [];
    const blocks = legend.entries.flatMap((entry) => {
      const block = entryBlock(entry, turned, document, settings, marks, pen, omitted, layers);
      return block ? [boxed(block, entry.box, pen)] : [];
    });
    return { blocks, omitted };
  };
  const whole = (blocks: Block[], flow: Flow, width: number | null) =>
    boxed(arrange(blocks, flow, { gap: legend.gap, width: width ?? Infinity, align: legend.align }), legend.box, pen);
  if (legend.layout !== "auto") {
    const { blocks, omitted } = built("row");
    return { block: blocks.length ? whole(blocks, legend.layout, legend.width) : null, omitted };
  }
  const [boxWidth, boxHeight] = legend.fit!;
  const tried = (["row", "column"] as Orientation[]).flatMap((turned) => {
    const { blocks, omitted } = built(turned);
    if (!blocks.length) return [];
    const ways: [Flow, number | null][] = [["column", null], ["row", null], ...wrapWidths(blocks, legend.gap).map((width): [Flow, number] => ["wrap", width])];
    return ways.map(([flow, width]) => ({ block: whole(blocks, flow, width), omitted, flow, width, turned }));
  });
  if (!tried.length) return { block: null, omitted: built("row").omitted };
  const fits = (block: Block) => block.width <= boxWidth + 1e-6 && block.height <= boxHeight + 1e-6;
  // Of those that fit, the one nearest the box's shape; if none does, the one that needs the box enlarged least.
  const shape = (block: Block) => Math.abs(Math.log(block.width / block.height / (boxWidth / boxHeight)));
  const room = (block: Block) => Math.min(boxWidth / block.width, boxHeight / block.height);
  const fitting = tried.filter(({ block }) => fits(block));
  const chosen = fitting.length
    ? fitting.reduce((best, next) => (shape(next.block) < shape(best.block) ? next : best))
    : tried.reduce((best, next) => (room(next.block) > room(best.block) ? next : best));
  return {
    block: chosen.block,
    omitted: chosen.omitted,
    fit: {
      box: [boxWidth, boxHeight],
      size: [chosen.block.width, chosen.block.height],
      fits: fitting.length > 0,
      layout: chosen.flow,
      width: chosen.width,
      entries: chosen.turned,
    },
  };
}

function entryBlock(
  given: LegendEntry,
  turned: Orientation,
  document: SceneDocument,
  settings: Settings,
  marks: readonly ArrowMark[],
  pen: Pen,
  omitted: Omitted[],
  layers: readonly SceneLayer[],
): Block | null {
  const entry = (given.layout === "auto" ? { ...given, layout: turned } : given) as LegendEntry & { layout: Flow };
  const leave = (reason: string) => {
    omitted.push({ kind: entry.kind, reason });
    return null;
  };
  if (!isOwn(entry)) {
    const draw = layers.map(({ legend }) => legend?.[entry.kind]).find(Boolean);
    if (!draw) return leave("nothing in this viewer draws it");
    const drawn = draw(entry, pen);
    omitted.push(...drawn.omitted);
    return drawn.block;
  }
  switch (entry.kind) {
    case "atoms": {
      const present = hillOrder([...new Set([
        ...sitesOf(document).symbols(),
        ...Object.values(document.mixedSites ?? {}).flatMap((parts) => parts.map((part) => part.symbol)),
      ])]);
      const listed = entry.elements ?? present;
      if (!listed.length) return leave("the structure has no atoms");
      const { radii, scale, stick } = drawStyleFor(settings, document, { guest: false });
      const drawn = listed.map((symbol) => atomRadius(symbol, radii, scale, stick));
      const largest = Math.max(...drawn);
      const block = swatches(
        listed.map((symbol, index) => ({
          key: symbol,
          color: hex(elementColorValue(symbol, settings.saturation)),
          runs: entry.labels[symbol] ?? plain(symbol),
          glyph: "disc" as const,
          opacity: 1,
          diameter: entry.sizes === "drawn" && largest > 0 ? Math.max(0.2, drawn[index] / largest) * LARGEST_ATOM * entry.size : undefined,
        })),
        entry,
        pen,
      );
      return titled(entry.title ?? [], block, entry.size, pen);
    }
    case "parts": {
      const parts = document.parts ?? [];
      const listed = entry.parts ? entry.parts.flatMap((name) => parts.filter((part) => part.name === name)) : parts.filter((part) => part.edge);
      const outlined = listed.filter((part) => part.edge);
      for (const part of listed) if (!part.edge) omitted.push({ kind: "parts", reason: `part ${part.name} has no outline (edge) to show` });
      if (!outlined.length) return leave("no part of the scene is outlined; give parts= an edge");
      const block = swatches(
        outlined.map((part) => ({
          key: part.name,
          color: part.edge!.color,
          runs: entry.labels[part.name] ?? plain(part.name),
          glyph: "ring" as const,
          opacity: part.edge!.opacity,
        })),
        entry,
        pen,
      );
      return titled(entry.title ?? [], block, entry.size, pen);
    }
    case "shapes":
      return titled(entry.title ?? [], swatches(entry.swatches, entry, pen), entry.size, pen);
    case "text":
      return lines(entry.lines, entry.size, entry.align, pen, entry.layout, entry.width ?? Infinity);
    case "arrows": {
      const legend = { ...entry.legend, layout: entry.layout === "row" ? ("row" as const) : ("column" as const) };
      const ink = legendInk(marks, legend, { ink: pen.ink, ground: pen.ground, face: pen.face });
      if (!ink) return leave("the picture inks no arrow, dot or cross; give arrows= in the same call");
      return {
        width: ink.width,
        height: ink.height,
        draw: (painter, left, top, pixels) => ink.draw(painter, left, top, pixels),
        placed: (left, top) => [{ kind: "arrows", left, top, width: ink.width, height: ink.height, kinds: ink.kinds }],
      };
    }
  }
}

/** The largest atom's disc in a key, against the type size. */
const LARGEST_ATOM = 1.2;

const hex = (value: number) => `#${value.toString(16).padStart(6, "0")}`;

/** The page's pen: its face, the ink that reads on `background`, measured and inked as labels are, with no halo. */
export function pagePen(background: string): Pen {
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  const ink = readableInk(background);
  const ruler = window.document.createElement("canvas").getContext("2d")!;
  return {
    ink,
    ground: background,
    face,
    // At 100 px and scaled down, where a face's rounding is lost. A key stands at its picture's very edge, so it
    // reaches as far as its glyphs do, an Å's ring above the ascent a label assumes included.
    measure: (runs, size) => {
      let { width, above, below } = measureRuns(runs, 100, face, ruler);
      for (const run of runs) {
        ruler.font = fontOf(run, 100, face, 400);
        const glyphs = ruler.measureText(run.text);
        above = Math.max(above, glyphs.actualBoundingBoxAscent + 100 * run.rise);
        below = Math.max(below, glyphs.actualBoundingBoxDescent - 100 * run.rise);
      }
      return { width: (width * size) / 100, above: (above * size) / 100, below: (below * size) / 100 };
    },
    write: (painter, runs, { left, baseline, size, color }) =>
      inkRuns(painter, runs, { left, baseline, size, face, color, ground: background, halo: 0 }),
  };
}
