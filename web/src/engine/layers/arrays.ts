/**
 * Typed arrays inside a description. The schema never walks them: they are lifted out before it looks, each leaving the
 * reference a saved layer would hold in its place, and put back in what it accepted. Contract: spec/engine/layers.md, Arrays.
 */
import type { Anchor } from "../marker-types";
import { base64, isTyped, refuse, written, type ColumnKind, type Numeric, type Resource, type Typed } from "./resources";
import { sha256 } from "./sha256";

/** One frame's values, for an array whose first axis is the run's frames. */
export type FrameFunction = (frame: number) => ArrayLike<number> | Promise<ArrayLike<number>>;
type Column = Typed | { frames: Typed } | FrameFunction;
type AnchorList = Column | { space: "fractional" | "cartesian"; values: Column | readonly number[] } | { space: "site"; sites: Column | readonly number[]; images: Column | readonly number[] };
/** `T` with a typed array, or a function that gives one frame, wherever it takes a list of numbers. */
export type LayerInput<T> = T extends readonly number[] ? (number extends T["length"] ? T | Column : T)
  : T extends readonly (infer Entry)[] ? (Anchor extends Entry ? T | AnchorList : number extends T["length"] ? LayerInput<Entry>[] : T)
    : T extends object ? { [Key in keyof T]: LayerInput<T[Key]> } : T;

/** Lists longer than this are checked as arrays, by one loop, rather than entry by entry by the schema. */
const LONG_LIST = 256;
const ANCHOR_KEYS = new Set(["centers", "points", "guides", "vertices", "starts", "ends"]);
/** Members the schema and the settings registry read as they are, never as arrays. */
const PLAIN_KEYS = new Set(["settings", "resources"]);
/** Whether a list is long and of numbers, or of anchors. */
const isBulk = (value: unknown, key = ""): value is unknown[] => Array.isArray(value) && value.length > LONG_LIST && (typeof value[0] === "number" || ANCHOR_KEYS.has(key));

export function detached(value: unknown): { skeleton: unknown; arrays: Map<string, unknown> } {
  const arrays = new Map<string, unknown>();
  const taken = new Set(Object.keys((value as { resources?: object } | null)?.resources ?? {}));
  const lift = (array: unknown): { resource: string } => {
    let index = arrays.size;
    while (taken.has(`array:${index}`)) index++;
    taken.add(`array:${index}`); arrays.set(`array:${index}`, array);
    return { resource: `array:${index}` };
  };
  const column = (held: unknown): unknown => typeof held === "function" ? { frames: lift(held) } : isTyped(held) ? lift(held)
    : isBulk(held) ? lift(held) : undefined;
  const walk = (held: unknown, key = ""): unknown => {
    const lifted = column(held);
    if (ANCHOR_KEYS.has(key) && (lifted || isBulk(held, key))) return { space: "cartesian", values: lifted ?? lift(held) };
    if (lifted) return lifted;
    if (Array.isArray(held)) return held.map(entry => walk(entry, key === "charts" ? "chart" : ""));
    if (!held || typeof held !== "object" || PLAIN_KEYS.has(key)) return held;
    return Object.fromEntries(Object.entries(held).map(([name, entry]) => [name, key === "chart" && name !== "frames" ? entry : walk(entry, name)]));
  };
  return { skeleton: walk(value), arrays };
}

export function attached(value: unknown, arrays: ReadonlyMap<string, unknown>): unknown {
  if (!value || typeof value !== "object") return value;
  const { resource } = value as { resource?: string };
  if (resource !== undefined && arrays.has(resource)) return arrays.get(resource);
  if (Array.isArray(value)) return Object.freeze(value.map(entry => attached(entry, arrays)));
  const made: any = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, attached(entry, arrays)]));
  // A long list of anchors stands again as the list it was, and a function as itself.
  if (made.space === "cartesian" && isBulk(made.values, "centers") && typeof made.values[0] === "object") return made.values;
  if (typeof made.frames === "function") return made.frames;
  return Object.freeze(made);
}

const INDEX_KEYS = new Set(["triangles", "segments", "paths", "sites", "labels", "square"]);
/** An array as a saved resource: its raw bytes in base64, and their digest. */
function resourceOf(values: Typed, kind: ColumnKind, shape: (length: number) => readonly number[]): Resource {
  const { array, dtype } = written(values, kind), bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
  return { encoding: "base64", dtype, shape: shape(array.length), sha256: sha256(bytes), data: base64(bytes) };
}
/** `description` with every array in place written as a named resource, and every resource read from a Source, as `held` has it, with its bytes. */
export function encoded(description: any, frames: number, held: ReadonlyMap<string, Numeric> = new Map()): any {
  const resources: Record<string, Resource> = Object.fromEntries(Object.entries<Resource>(description.resources ?? {}).map(([id, resource]) => {
    if (resource.encoding !== "source") return [id, resource];
    const values = held.get(id) as Typed ?? refuse(`resources.${id}`, "an array read whole: one read a frame at a time is written by save()");
    return [id, resourceOf(values, resource.dtype === "uint32" ? "index" : resource.dtype === "int32" ? "image" : "float", () => resource.shape)];
  }));
  const names = new Map<string, Map<unknown, string>>();
  let index = 0;
  const name = (values: Typed, key: string, framed: boolean): { resource: string } => {
    const kind = INDEX_KEYS.has(key) ? "index" : key === "images" ? "image" : "float";
    const known = names.get(kind) ?? new Map<unknown, string>(); names.set(kind, known);
    let id = known.get(values);
    if (!id) {
      while (resources[`array:${index}`]) index++;
      id = `array:${index}`; known.set(values, id);
      resources[id] = resourceOf(values, kind, length => framed ? [frames, length / frames] : [length]);
    }
    return { resource: id };
  };
  const walk = (held: any, key = ""): any => {
    if (typeof held === "function") refuse(key, "an array: a function's frames are written by save()");
    if (isTyped(held)) return name(held, key, false);
    if (!held || typeof held !== "object" || PLAIN_KEYS.has(key)) return held;
    if (Array.isArray(held)) return isBulk(held, key) ? held : held.map(entry => walk(entry));
    if (isTyped(held.frames) && Object.keys(held).length === 1) return { frames: name(held.frames, key, true) };
    return Object.fromEntries(Object.entries(held).map(([entry, value]) => [entry, walk(value, entry)]));
  };
  const made = walk(description);
  return Object.keys(resources).length ? { ...made, resources } : made;
}
