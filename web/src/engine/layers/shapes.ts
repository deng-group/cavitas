/**
 * One layer description from one call: `tube(points, { radius: 0.2 })`. `cavitas.shapes` in Python takes the same
 * arguments by the same names. Contract: spec/engine/layers.md, Shapes in one call.
 */
import type { Anchor } from "../marker-types";
import type { ColorScale } from "../colormaps";
import type { FrameFunction } from "./arrays";
import { ENGINE_API } from "./migrate";
import { isTyped, refuse, type Numeric, type Typed } from "./resources";
import type { LayerDescription } from "./schema";

/** Numbers, or every frame's: a function that gives one frame's, or an array whose first axis is the frames. */
export type Values = Numeric | { frames: Typed } | FrameFunction;
/** Where shapes stand: triples of numbers, anchors, or sites. A site stands in the copy its image names; with none, in the one that is in the lattice box on each frame, and points joined into one line, path or mesh go with the first of them. */
export type Places = Values | readonly (readonly number[])[] | readonly Anchor[] | { sites: Values; images?: Values };
/** A value, or a declared setting standing for it. */
type Setting<T> = T | { setting: string };
/** What every shape takes. */
export interface ShapeOptions {
  /** What triples are measured in: Å (`cartesian`, the default) or the cell's own coordinates. */
  space?: "cartesian" | "fractional";
  /** `unwrapped` (the default) draws the shape as given in every displayed cell, `cell` wraps it into them, `none` draws it once. */
  periodicity?: "unwrapped" | "cell" | "none";
  /** `#rrggbb`. */
  color?: Setting<string>;
  /** 0 to 1. */
  opacity?: Setting<number>;
  visible?: Setting<boolean>;
  /** A number a piece, or a point of a tube, a line or a mesh, drawn through `map` and `range`, or `palette`. */
  values?: Values;
  map?: ColorScale;
  /** The values at the two ends of the map; the least and the largest of them when left out. */
  range?: readonly [Setting<number>, Setting<number>];
  scale?: "linear" | "log";
  /** Categories in place of a map: every value there is, its colour and its name in the legend. */
  palette?: readonly { value: number; color: string; label: string }[];
  /** The values' name in the legend, and their unit. */
  label?: string;
  unit?: string;
}
export interface TubeOptions extends ShapeOptions {
  radius?: Setting<number>;
  /** The frame of each point; with `before` or `after`, only the stretch that many frames either side of the playhead shows. */
  frames?: Numeric;
  before?: Setting<number> | null;
  after?: Setting<number> | null;
  /** The first point of each path, where `points` holds several. */
  paths?: Numeric;
}

export interface RibbonOptions extends ShapeOptions {
  /** One length, or two a point: what the stretch after it begins and ends with. */
  width?: Setting<number> | Values;
  thickness?: Setting<number> | Values;
  /** 1 for a stretch with flat faces and square edges. */
  square?: Values;
  /** How far, from 0 to 1, each point is drawn towards the middle of itself and its neighbours. */
  smooth?: Values;
  paths?: Numeric;
}

const isFrames = (value: unknown): boolean => typeof value === "function" || typeof value === "object" && value !== null && "frames" in value;
const isAnchor = (value: unknown): boolean => typeof value === "object" && value !== null && ("site" in value || "fractional" in value || "cartesian" in value);

function placed(places: Places, space: ShapeOptions["space"] = "cartesian"): any {
  if (typeof places === "object" && "sites" in places) {
    const { sites, images } = places;
    return { space: "site", sites, ...(images !== undefined && { images }) };
  }
  if (!Array.isArray(places) || typeof places[0] === "number") return { space, values: places };
  if (!places.length || isAnchor(places[0])) return places;
  const values = new Float64Array(places.length * 3);
  places.forEach((point, index) => {
    if ((point as ArrayLike<number>)?.length !== 3) refuse(`places.${index}`, "x, y and z", JSON.stringify(point));
    values.set(point as ArrayLike<number>, index * 3);
  });
  return { space, values };
}
function mappingOf({ values, map = "viridis", range, scale = "linear", palette, label, unit }: ShapeOptions): any {
  const legend = label === undefined ? {} : { legend: { label, ...(unit === undefined ? {} : { unit }) } };
  return palette ? { values, palette, ...legend } : { values, mapping: { map, range: range ?? spread(values!), scale }, ...legend };
}
/** The least and the largest of `values`. */
function spread(values: Values): [number, number] {
  const numbers = isTyped((values as { frames?: unknown }).frames) ? (values as { frames: Typed }).frames : values;
  if (typeof numbers === "function" || !("length" in numbers)) refuse("range", "a range: a function's frames are not all here to read one from");
  let low = Infinity, high = -Infinity;
  for (let index = 0; index < numbers.length; index++) { low = Math.min(low, numbers[index]); high = Math.max(high, numbers[index]); }
  return low <= high ? [low, high] : [0, 1];
}
const given = (members: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined));
const framed = (value: any): boolean => isFrames(value) || Boolean(value) && typeof value === "object" && !isTyped(value) && !(Array.isArray(value) && typeof value[0] !== "object") && Object.values(value).some(framed);

/** What every shape takes, beside its own. */
const OPTIONS = ["space", "periodicity", "color", "opacity", "visible", "values", "map", "range", "scale", "palette", "label", "unit"];
const OWN: Record<string, readonly string[]> = {
  tube: ["radius", "frames", "before", "after", "paths"], ribbon: ["width", "thickness", "square", "smooth", "paths"], spheres: ["radius"], lines: ["width", "segments"],
  arrows: ["radius", "headLength", "headRadius"], labels: ["size", "leader", "halo", "haloWidth"], "field-surface": ["shape", "level"], colours: ["sites"],
};
/** Refuse an option the shape does not take, so that one written wrong is not passed over. */
function known(shape: string, options: object): void {
  for (const name of Object.keys(options)) if (!OPTIONS.includes(name)) refuse(name, `one of the options this shape takes, ${[...OWN[shape] ?? [], ...OPTIONS].join(", ")}`);
}

function layer(shape: Record<string, unknown> | null, options: ShapeOptions, more: Record<string, unknown> = {}, atomChannels?: unknown[]): LayerDescription {
  known(shape?.primitive as string ?? "colours", options);
  const { periodicity = "unwrapped", visible, color, opacity, values, ...rest } = options;
  const primitives = shape ? [given({ id: shape.primitive, ...shape, style: color === undefined && opacity === undefined ? undefined : given({ color, opacity }),
    paint: values === undefined ? undefined : mappingOf({ values, ...rest }) })] : [];
  const data = given({ primitives, atomChannels });
  return given({ engineApi: ENGINE_API, periodicity, visible, time: { mode: framed([primitives.map(({ id: _id, ...held }) => held), atomChannels ?? []]) ? "perFrame" : "static", data }, ...more }) as unknown as LayerDescription;
}

/** A path through `points`, `radius` Å thick. */
export function tube(points: Places, { radius = 0.1, frames, before, after, paths, ...options }: TubeOptions = {}): LayerDescription {
  const window = before === undefined && after === undefined ? undefined : { mode: "playhead", before: before === undefined ? null : before, after: after === undefined ? 0 : after };
  return layer({ primitive: "tube", points: placed(points, options.space), radius, ...given({ sampleFrames: frames, paths }) }, options, { window });
}
/** A flat band along `points`; the wide side of the stretch after each point lies towards its guide. */
export function ribbon(points: Places, guides: Places, { width = 2, thickness = 0.4, square, smooth, paths, ...options }: RibbonOptions = {}): LayerDescription {
  return layer({ primitive: "ribbon", points: placed(points, options.space), guides: placed(guides, options.space), widths: width, thicknesses: thickness, ...given({ square, smooth, paths }) }, options);
}
/** A sphere a place, of one `radius` in Å or one each. */
export function spheres(centers: Places, { radius = 0.3, ...options }: ShapeOptions & { radius?: Setting<number> | Values } = {}): LayerDescription {
  return layer({ primitive: "spheres", centers: placed(centers, options.space), radii: radius }, options);
}
/** Every two of the points, as they come. */
function pairsOf(held: any): Uint32Array {
  const column = Array.isArray(held) ? held : held.sites ?? held.values;
  if (isFrames(column)) refuse("segments", "pairs of point numbers, such as [0, 1], since places that change with the frame do not say here how many there are");
  return Uint32Array.from({ length: Math.floor(column.length / (column === held || held.sites ? 2 : 6)) * 2 }, (_, index) => index);
}
/** Straight lines, `width` Å across. `segments` holds pairs of point numbers; left out, every two points are a line. */
export function lines(points: Places, { width = 0.05, segments, ...options }: ShapeOptions & { width?: Setting<number>; segments?: Numeric } = {}): LayerDescription {
  const held = placed(points, options.space);
  return layer({ primitive: "lines", points: held, segments: segments ?? pairsOf(held), width }, options);
}
/** An arrow from each start to its end; lengths and radii in Å. */
export function arrows(starts: Places, ends: Places, { radius = 0.08, headLength = 0.4, headRadius = 0.2, ...options }: ShapeOptions & { radius?: Setting<number>; headLength?: Setting<number>; headRadius?: Setting<number> } = {}): LayerDescription {
  return layer({ primitive: "arrows", starts: placed(starts, options.space), ends: placed(ends, options.space), radius, headLength, headRadius }, options);
}
/** Triangles: three numbers of `vertices` each. */
export function mesh(vertices: Places, triangles: Numeric, options: ShapeOptions = {}): LayerDescription {
  return layer({ primitive: "mesh", vertices: placed(vertices, options.space), triangles }, options);
}
/**
 * Words on the picture, one of `texts` a place, `size` CSS pixels high. With `leader`, a text that would lie on another goes out on a line.
 * A text at an atom follows it. Both `places` and `texts` may be functions of the frame, for words or places that change as the run plays.
 */
export function labels(places: Places, texts: Texts, { size = 12, leader = false, halo, haloWidth, ...options }: ShapeOptions & { size?: Setting<number>; leader?: Setting<boolean>; halo?: Setting<string> | null; haloWidth?: Setting<number> } = {}): LayerDescription {
  const byFrame = typeof texts === "function" || typeof places === "function" || framed(places);
  const entries = byFrame ? async (frame: number) => {
    const said = typeof texts === "function" ? await texts(frame) : texts;
    return entriesOf(placed(await placesAt(places, frame, said.length), options.space), said);
  } : entriesOf(placed(places, options.space), texts as readonly string[]);
  return layer({ primitive: "labels", entries, size, leader, ...given({ halo, haloWidth }) }, options);
}
export type Texts = readonly string[] | ((frame: number) => readonly string[] | Promise<readonly string[]>);
/** One frame's places, `count` of them. */
async function placesAt(places: Places, frame: number, count: number): Promise<any> {
  const at = async (held: any, width: number) => typeof held === "function" ? await held(frame) : isTyped(held?.frames) ? held.frames.subarray(frame * width * count, (frame + 1) * width * count) : held;
  if (typeof places !== "object" || !("sites" in places)) return at(places, 3);
  return { sites: await at(places.sites, 1), images: await at(places.images, 3) };
}
function entriesOf(held: any, texts: readonly string[]): object[] {
  const triple = (values: ArrayLike<number>, index: number) => [0, 1, 2].map((axis) => values[3 * index + axis]);
  const count = Array.isArray(held) ? held.length : held.space === "site" ? held.sites.length : held.values.length / 3;
  if (count !== texts.length) refuse("texts", "one text a place", `${texts.length} for ${count}`);
  return texts.map((text, index) => ({ text, at: Array.isArray(held) ? held[index] : held.space === "site" ? { site: held.sites[index], ...(held.images && { image: triple(held.images, index) }) } : { [held.space]: triple(held.values, index) } }));
}
/** Colour atoms by a value each, in file order, or only the atoms of `sites`. */
export function atomColors(values: Values, { sites, visible, ...options }: ShapeOptions & { sites?: Values } = {}): LayerDescription {
  known("colours", options);
  return layer(null, { visible }, {}, [given({ target: "color", sites, ...mappingOf({ ...options, values }) })]);
}
/** The surface where a grid over the cell crosses `level`. Sample `i` of `n` along an axis stands `(i + 0.5) / n` of the way; `values` runs along c fastest, then b, then a. */
export function field(values: Values, { shape, level, ...options }: ShapeOptions & { shape: readonly [number, number, number]; level: Setting<number> }): LayerDescription {
  return layer({ primitive: "field-surface", field: { kind: "scalar", shape, values, level } }, options);
}
