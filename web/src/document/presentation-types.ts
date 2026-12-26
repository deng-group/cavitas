import type { Vec3, Floats, CellIndex, StepDocument, RigidMoveDocument } from "../types";
import type { LabelRun } from "../viewer/labels";
import type { Block as VolumeBlock } from "./codec";

/**
 * Shared across a compatible frame run; arrays use this document's site order.
 *
 * Its per-site lists are records or, in a large scene, typed columns (three a
 * site for a point): read them through `envelopeOf` (`document/context.ts`).
 */
export interface PeriodicContext {
  id: string;
  index: number;
  tracks: number[] | Uint32Array;
  fractionalLow: Vec3[] | Floats;
  fractionalHigh: Vec3[] | Floats;
  low: Vec3[] | Floats;
  high: Vec3[] | Floats;
  units: number[][];
  /** The bodies of a fetched run that travel a cell or more, a list of sites each (`viewer/travelling.ts`). */
  travels?: number[][];
  required: { site: number; image: CellIndex }[];
  incoming?: { mapping: number[]; turns: RigidMoveDocument[]; step: StepDocument } | null;
}

export type Projection = "perspective" | "orthographic";

/**
 * What a plain scroll over the scene does.
 *
 * A wheel and a trackpad's two fingers arrive as the same event, and the viewer
 * guesses which it is from how finely the deltas are reported. `auto` trusts
 * that guess — zoom from a wheel, pan from a surface — and the other two settle
 * it for a device that manages to look like both. A pinch always zooms, and
 * holding ctrl or command always zooms, whichever is chosen here.
 */
export type ScrollGesture = "auto" | "zoom" | "pan";

/** Whose a plain scroll over the scene is: `auto` is the page's in a notebook frame, the scene's elsewhere. */
export type PlainScroll = "auto" | "page" | "scene";

/** What Ctrl + scroll (⌘ + scroll on a Mac) does. */
export type CtrlScroll = "zoom" | "pan";

/** What Alt + scroll (⌥ + scroll on a Mac) does. */
export type AltScroll = "fog" | "off";

/**
 * What a drag turns the scene about.
 *
 * `center` turns it about the middle of what is on the canvas, so the picture
 * stays where it is however far it is turned, which is what framing a figure
 * asks for. `pointer` turns it about whatever the drag started from, so a bond
 * dragged from stays under the finger while the structure swings around it,
 * which is how one site is inspected from every side without chasing it back
 * to the middle each time.
 */
export type RotationPivot = "center" | "pointer";

/**
 * How hard the light falls across an atom, a stick and a polyhedron.
 *
 * `shaded` is 3Dmol's own lighting, kept so a figure made before this setting
 * existed still reproduces: one directional light, no ambient term, and so a
 * hard-edged crescent of pure black across the unlit half of every sphere.
 * `soft` and `matte` spread that light over the whole sphere and lift its
 * darkest point onto a floor, which takes the crescent out without taking the
 * modelling out with it. See `design-rendering.md`.
 */
export type RenderStyle = "shaded" | "soft" | "matte";

/**
 * Which table an atom is drawn at the size of, which is a claim before it is a look.
 *
 * `vdw` is the van der Waals radius -- the room an atom keeps from an atom it is
 * not joined to, and the surface the cavity search measured its voids against.
 * Drawn at it, a marker stands in exactly the room the atoms leave and the
 * picture and the reported radius are one claim. It is the only setting under
 * which the scene is a statement about space.
 *
 * `covalent` is the size an atom has while it is *joined*: two bonded atoms just
 * touch, where at their van der Waals radii they interpenetrate deeply. It says
 * nothing about room and it is how a structure is read -- at full van der Waals
 * a framework is a solid brick with the linkers, the nodes and the channels that
 * are the whole subject buried inside it. That is why it is the default, and it
 * is the only reason.
 *
 * The scale means the same under both -- the whole radius, undiminished, at 1.00
 * -- so changing table is never a change in what the number beside it means.
 */
export type AtomRadii = "vdw" | "covalent";

/** How the edge of a cavity marker is separated from the scene around it. */
export type CavityBorderMode = "rim" | "none";

/**
 * How a cavity marker is painted, which is a claim about what a void is.
 *
 * `blur` is a Gaussian in the distance from the middle of the marker's disc, so
 * it is densest where the void is deepest and has faded to nothing by the
 * silhouette. The colour has no wall anywhere -- which is the whole argument,
 * because a wall is what makes a lattice of markers read as a heap of bubbles,
 * and two of these overlapping add two faint tails rather than stacking one
 * wash on another. Its border is a hairline in its own colour at its own
 * radius, which is the only line it has.
 *
 * `acrylic` is the same disc painted evenly, with a fine grain in the colour so
 * that a large flat translucent area does not read as a hole cut in the page.
 *
 * `solid` is the even wash at full colour, drawn the old way -- it hides the
 * marker behind it, and its border is a wider sphere at a width in angstrom. It
 * is what every figure made before this setting existed was drawn with.
 */
export type CavityStyle = "blur" | "acrylic" | "solid";

/** How a step between two structures is drawn. */
export type TransitionMode = "morph" | "cut";

/** What path a playing sequence takes between its frames. */
export type PlaybackPath = "curve" | "straight";

/**
 * What the panel holds.
 *
 * Declared in `state/schema.ts` and inferred from it, so there is no second
 * description of a setting to fall out of step with the first. The doc comments
 * that used to live on this interface moved there, beside the default and the
 * validation they belong with.
 */
import type { Settings } from "../settings/schema";

export type { Settings };

/** What was set by hand on one named thing of the scene, in place of the shared settings. */
export interface MarkOverride {
  color?: string;
  opacity?: number;
  hidden?: boolean;
}
/** Per-cavity departures from the shared cavity settings, as Python's `cavity_overrides=` names them. */
export type CavityOverride = MarkOverride;

/** A guest pose as the panel currently has it, in degrees and angstroms. */
export interface Pose {
  angles: Vec3;
  shift: Vec3;
}

/**
 * A sequence's poses, by frame index and then by guest label, holding only the
 * guests a hand has moved on that frame. Each is read against its own frame.
 */
export type FramePoses = Record<string, Record<string, Pose>>;

/** One drawn cell: which lattice image it is, where it sits, how faint it is. */
export interface Cell {
  index: CellIndex;
  offset: Vec3;
  opacity: number;
  central: boolean;
}

/** How the atoms of one element inside a model are drawn, sized from that element. */
export interface ElementStyle {
  element: string;
  style: Record<string, unknown>;
}

/** The atoms of one 3Dmol model, so an edited site can be found again in it. */
export interface ModelEntry {
  model: number;
  entries: { site: number; offset: Vec3; completion?: boolean }[];
  /** Every element the model holds, named once, in the order it was first met. */
  elements: string[];
  /** One style per element: a sphere takes its radius from the element it draws. */
  styles: ElementStyle[];
  /** Whether they stand in the cell under study, which decides how far they fade. */
  central: boolean;
  /** Whether they are a guest, which is styled and faded apart from the framework. */
  guest: boolean;
}

/** A packed block as `document/codec.ts` reads it. */

/** One shape placed by hand (`cavitas/studio/shapes.py`): its triangles where they stand, and its label if it has one. */
export interface ShapeDocument {
  center: Vec3;
  /** Its circumradius, Å: how far a label stands clear of it. */
  radius: number;
  color: string;
  opacity: number;
  /** The words `legend={"shapes": ...}` sets beside its colour; shapes with the same label share one swatch. */
  label?: string;
  /** Present on a line: its ends as given, cartesian Å, its diameter, style, and how many rods (dashes) draw it. */
  line?: { from: Vec3; to: Vec3; width: number; style: "solid" | "dashed"; pieces: number };
  positions: VolumeBlock;
  normals: VolumeBlock;
  /** "both" on a mesh: drawn from either side, as an open sheet must be. Absent on a solid and a line: front faces only. */
  sides?: "both";
  /** A mesh's `vertex_colors`: an RGB in 0–1 a corner, blended across each triangle in place of `color`. */
  colors?: VolumeBlock;
  text?: string;
  runs?: LabelRun[];
  textSize?: number;
  textColor?: string | null;
  textMargin?: number;
  /** The border round its text: a CSS colour, or null for none; absent for the picture's ground. */
  textHalo?: string | null;
  /** How far that border reaches beyond the glyphs, CSS pixels; absent for 0.16 em. */
  textHaloWidth?: number;
  /** False: its text stands centred on the shape (a line's middle), with no search and no leader. */
  leader?: boolean;
}

/** The document's `volume` record (`cavitas/studio/volume_layer.py`): every geometry cartesian, Å, in the cell. */
export interface VolumeDocument {
  version: number;
  cell: number[][];
  /** A dot's diameter, CSS pixels. */
  dot: number;
  /** The dots' fractional coordinates in the cell, `u16` steps of 1/65535. */
  cloud: { points: VolumeBlock; count: number; source: string; of: number | null };
  peak?: number;
  integral?: number;
  grid?: number[];
  /** Normalized scalar samples, C order; origin is fractional sample zero. */
  field?: VolumeBlock;
  origin?: number[];
  /** Each level's triangles, three corners a triangle. */
  surfaces?: { fraction: number; value: number; enclosed: number; positions: VolumeBlock; normals: VolumeBlock }[];
}
