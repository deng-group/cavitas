/**
 * What a layer worked out from the scene on screen may hold (`spec/engine/layers.md`, "Layers worked out from the scene").
 *
 * A mark is a sphere of space rather than a body: unlit, washed in one colour, with an outline and a badge. A region is a
 * part of a labelled grid drawn as the surface round it. Both are plain data and functions over it; neither names what the
 * feature that made them found.
 */
import type { CellIndex, MarkOverride, RegionGridDocument, SceneDocument, Settings, Vec3 } from "../types";
import type { ElementTextSpec } from "./labels";
import type { LayerDescription } from "./layers/schema";
import type { Block, Pen } from "../viewer/legend/blocks";

/** One sphere of space. Whatever else a feature puts on it is handed back to `shown` and `paint`. */
export interface Mark {
  /** What text, a label's target and a step between frames know it by. */
  name: string;
  center: Vec3;
  radius: number;
  /** The lattice shifts at which it also reaches into the cell. */
  images: readonly CellIndex[];
  /** Where its badge stands, when not at its centre. */
  badgeAt?: Vec3;
  /** The marks of a neighbouring frame of the same run it continues. */
  source?: readonly string[];
  /** Badges in place of the one at its centre, each with the ground it names. */
  pieces?: readonly { at: Vec3; area?: { radius: number; points: Vec3[] } }[];
}

/** The marks of every frame of a run. */
export interface MarkSeries<M extends Mark = Mark> {
  /** The same object for as long as the run was searched once: a new one is a new answer, and arrives as one. */
  of: object;
  count: number;
  frame(index: number): readonly M[];
  /** Which mark of frame `first` is which of the next, by name; null on the side it is missing from. */
  links(first: number, before: readonly M[], after: readonly M[]): readonly (readonly [string | null, string | null])[];
}

export interface MarkPaint {
  color: string;
  opacity: number;
  hidden?: boolean;
  /** The badge's words; no badge when left out. */
  badge?: string;
}

/** How a layer's marks are drawn, all of them alike. */
export interface MarkLook {
  fill: "blur" | "acrylic" | "solid";
  /** Whether a mark in front hides the one behind it. */
  hides: boolean;
  /** Whether overlapping marks add up. */
  blend: boolean;
  border: { width: number; opacity: number } | null;
  /** The copies across the cell's faces and in the other cells; null keeps the mark's own strength, faded with the cell. */
  copies: { faces: boolean; cells: boolean; opacity: number | null; borderWidth: number | null; borderOpacity: number | null };
  badges: { opacity: number; inFront: boolean; cells: boolean } | null;
}

export interface Marks<M extends Mark = Mark> {
  /** What one of them is called where a report names it: "cavity". */
  kind: string;
  /** Off, nothing is drawn and what is drawn leaves at once, but the marks are still held. */
  visible: boolean;
  still: readonly M[];
  series: MarkSeries<M> | null;
  /** For frames nobody searched: the frame whose marks stand for one, which the framework then carries. Null when every frame has its own. */
  standsFor: ((frame: number) => number) | null;
  look: MarkLook;
  /** Which of one frame's marks are drawn. */
  shown(marks: readonly M[]): readonly M[];
  paint(mark: M): MarkPaint;
  /** Words printed on the marks, by their names (`ids`). */
  text?: readonly ElementTextSpec[];
  /** What stands for the marks in cells too far away to draw them one by one. */
  far?: readonly { center: Vec3; radius: number; images: readonly CellIndex[]; color: string; opacity: number }[];
}

/** One frame's regions: the grid, and for each region number (from 1) its colour, or null for one not drawn. */
export interface FrameRegions {
  grid: RegionGridDocument;
  colors: (string | null)[];
  opacities?: number[];
  /** What each region is, so one on a single frame of a step fades. */
  labels?: (string | null)[];
}

export interface Regions {
  /** One frame's regions for the whole run, or every frame's; null where a frame has none. */
  frames: (FrameRegions | null)[];
  standsFor: ((frame: number) => number) | null;
  opacity: number;
  copies: { cells: boolean; opacity: number | null };
  outline: { edges: boolean; creases: boolean; width: number; color: string | null; opacity: number } | null;
  /** The regions turned inside out: the cell filled with this colour wherever no drawn region is. */
  inverse?: { color: string };
}

/** One entry of the scene's key, drawn by the layer that knows what its colours mean. */
export interface LegendDrawing {
  block: Block | null;
  omitted: { kind: string; reason: string }[];
}

export interface SceneLayer {
  /** What it draws of the shapes any layer may hold, as `api.shapes` makes them; the same description until something of it changes. */
  shapes?: LayerDescription | null;
  marks?: Marks<any> | null;
  regions?: Regions | null;
  /** An answer is on its way: what the layer last held stays until it comes. */
  waiting?: boolean;
  /** It comes and goes with the pointer, as a name beside it does, and has no row on the feature's page. */
  passing?: boolean;
  /** The kinds of legend entry it draws. */
  legend?: Record<string, (entry: any, pen: Pen) => LegendDrawing>;
}

/** What a layer is worked out from: the scene, the viewer's settings, and what was set by hand on named things. */
export interface SceneInputs {
  document: SceneDocument;
  settings: Settings;
  overrides: Record<string, MarkOverride>;
}

/** Asked again whenever the scene or a setting changes; what it does not change it answers with the same object. */
export type Describe = (scene: SceneInputs) => SceneLayer | null;
