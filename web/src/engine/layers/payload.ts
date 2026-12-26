/** One frame's shapes and atom values, checked and turned into the columns drawing reads. Contract: spec/engine/layers.md. */
import type { Anchor } from "../marker-types";
import type { LayerContext } from "./binding";
import { ordered } from "./checks";
import { followed, join, pointsOf, whereAt, type Points } from "./points";
import { column, fitting, refuse, type ColumnKind, type Numeric } from "./resources";
import { isNumbers } from "./rows";

export interface BoundFrame { primitives: any[]; atomChannels: any[] }
/** A value, or the setting that stands for it. */
export type Settled = <T>(held: T) => Exclude<T, { setting: string }>;
const dot = (a: number[], b: number[]) => a.reduce((v, x, i) => v + x * b[i], 0);
const determinant = (a: number[][]) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
const isThree = (value: unknown, whole = false): boolean => Array.isArray(value) && value.length === 3 && value.every(whole ? Number.isInteger : Number.isFinite);
/** What each value a setting may stand for has to be. */
const COLOR = { is: (v: unknown) => typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v), called: "a colour setting, #rrggbb" };
const LENGTH = { is: (v: unknown) => Number.isFinite(v) && (v as number) > 0, called: "a positive number setting" };
const NUMBER = { is: Number.isFinite, called: "a number setting" };
const COUNT = { is: (v: unknown) => Number.isFinite(v) && (v as number) >= 0, called: "a setting of zero or more" };
const SHARE = { is: (v: unknown) => Number.isFinite(v) && (v as number) >= 0 && (v as number) <= 1, called: "a setting from 0 to 1" };
const SWITCH = { is: (v: unknown) => typeof v === "boolean", called: "an on/off setting" };
const LENGTHS = ["radius", "radii", "width", "widths", "thicknesses", "headLength", "headRadius", "size"];

export function payloadReader(held: ReadonlyMap<string, Numeric>, context: LayerContext, value: Settled) {
  const setting = (reference: any, wanted: typeof LENGTH, path: string): void => {
    if (typeof reference?.setting === "string" && !wanted.is(value(reference))) refuse(`${path}.setting`, `${reference.setting} to be ${value(reference) === undefined ? "a declared setting" : wanted.called}`, value(reference) === undefined ? undefined : JSON.stringify(value(reference)));
  };
  const columns = new WeakMap<object, Points>();
  const points = (input: any, path: string): Points => {
    let made = columns.get(input);
    if (!made) columns.set(input, made = anchored(input, path));
    return made;
  };
  const anchored = (input: any, path: string): Points => {
    if (Array.isArray(input)) {
      input.forEach((anchor: Anchor, index) => {
        const keys = Object.keys(anchor);
        const known = "site" in anchor ? Number.isSafeInteger(anchor.site) && anchor.site >= 0 && (keys.length === 1 || keys.length === 2 && isThree(anchor.image, true))
          : keys.length === 1 && isThree((anchor as any).fractional ?? (anchor as any).cartesian);
        if (!known) refuse(`${path}.${index}`, "a site, with its image or alone, a fractional or a cartesian point", JSON.stringify(anchor));
      });
      return within(pointsOf(input), path);
    }
    if (input.space === "site") {
      const where = column(input.sites, held, `${path}.sites`, "index");
      if (input.images === undefined) return within(followed(where), path);
      const xyz = column(input.images, held, `${path}.images`, "image");
      if (xyz.length !== where.length * 3) refuse(path, "one image triple per site", `${xyz.length} numbers for ${where.length} sites`);
      return within({ count: where.length, xyz, where }, path);
    }
    const xyz = column(input.values, held, `${path}.values`);
    if (xyz.length % 3) refuse(path, "packed coordinate triples", `${xyz.length} numbers`);
    return { count: xyz.length / 3, xyz, where: input.space === "fractional" ? -1 : -2 };
  };
  const within = (made: Points, path: string): Points => {
    for (let index = 0; index < made.count; index++) if (whereAt(made, index) >= context.sites) refuse(`${path}.${index}.site`, `a site from 0 to ${context.sites - 1}`, whereAt(made, index));
    return made;
  };
  const mapping = (map: any, values: Numeric, path: string): void => {
    map.range.forEach((end: unknown, index: number) => setting(end, NUMBER, `${path}.range.${index}`));
    const [low, high] = map.range.map(value);
    if (low > high) refuse(`${path}.range`, "an ascending range", `${low} to ${high}`);
    if (map.window && map.window[0] > map.window[1]) refuse(`${path}.window`, "an ascending window", map.window.join(" to "));
    if (map.scale !== "log") return;
    if (low <= 0) refuse(path, "positive log range and values", `a range from ${low}`);
    fitting(values, values.length, path, "positive log range and values", v => v > 0);
  };
  const palette = (entries: any[], values: Numeric, path: string): void => {
    const listed = new Set(entries.map(entry => entry.value));
    if (listed.size !== entries.length) refuse(path, "each value once", `${entries.length} entries for ${listed.size} values`);
    for (let index = 0; index < values.length; index++) if (!listed.has(values[index])) refuse(path, `an entry for every value; there is none for ${values[index]}, and there are ${[...listed].join(", ")}`);
  };
  const paint = (input: any, count: number, path: string): any => {
    const values = column(input.values, held, `${path}.values`);
    fitting(values, count, `${path}.values`, "one value per point/center/arrow/vertex");
    if (input.mapping) mapping(input.mapping, values, `${path}.mapping`); else palette(input.palette, values, `${path}.palette`);
    return { ...input, values };
  };
  const primitive = (input: any, path: string): any => {
    const p = { ...input };
    const numbers = (key: string, kind: ColumnKind = "float") => p[key] = column(p[key], held, `${path}.${key}`, kind);
    const place = (key: string): number => (p[key] = points(p[key], `${path}.${key}`)).count;
    for (const key of LENGTHS) setting(p[key], LENGTH, `${path}.${key}`);
    setting(p.style?.color, COLOR, `${path}.style.color`); setting(p.style?.opacity, SHARE, `${path}.style.opacity`);
    let count = 1;
    const pathsOf = (): Numeric => {
      const firsts = p.paths ? numbers("paths", "index") : [0];
      if (count < 2 || firsts[0] !== 0 || !firsts.length) refuse(`${path}.points`, "at least two points a path, the first path from point 0", count < 2 ? `${count} points` : `paths from ${firsts[0]}`);
      for (let at = 0; at < firsts.length; at++) if ((firsts[at + 1] ?? count) - firsts[at] < 2) refuse(`${path}.${p.paths ? "paths" : "points"}`, "at least two points a path", `${(firsts[at + 1] ?? count) - firsts[at]} in path ${at}`);
      return firsts;
    };
    switch (p.primitive) {
      case "spheres": {
        count = place("centers");
        if (isNumbers(p.radii) || p.radii.resource) {
          fitting(numbers("radii"), count, `${path}.radii`, "one positive radius per center", v => v > 0);
        }
        break;
      }
      case "tube": {
        count = place("points");
        const firsts = pathsOf();
        if (p.sampleFrames) {
          const times = numbers("sampleFrames");
          fitting(times, count, `${path}.sampleFrames`, `one in-range frame per point, 0 to ${context.frames - 1}`, v => v >= 0 && v <= context.frames - 1);
          for (let path_ = 0; path_ < firsts.length; path_++) ordered(times, `${path}.sampleFrames`, true, firsts[path_], firsts[path_ + 1] ?? count);
        }
        break;
      }
      case "ribbon":
        count = place("points");
        if (place("guides") !== count) refuse(`${path}.guides`, "one guide a point", `${p.guides.count} for ${count}`);
        pathsOf();
        for (const key of ["widths", "thicknesses"]) if (isNumbers(p[key]) || p[key].resource) {
          fitting(numbers(key), 2 * count, `${path}.${key}`, "two positive lengths a point", v => v > 0);
        }
        if (p.square) fitting(numbers("square", "index"), count, `${path}.square`, "a 0 or a 1 a point", v => v < 2);
        if (p.smooth) fitting(numbers("smooth"), count, `${path}.smooth`, "a number in [0,1] a point", v => v >= 0 && v <= 1);
        break;
      case "lines": case "mesh": {
        const mesh = p.primitive === "mesh";
        count = place(mesh ? "vertices" : "points");
        const key = mesh ? "triangles" : "segments", indices = numbers(key, "index"), complete = `complete in-range triangle/segment indices, 0 to ${count - 1}`;
        if (indices.length % (mesh ? 3 : 2)) refuse(`${path}.${key}`, complete, `${indices.length} numbers`);
        fitting(indices, indices.length, `${path}.${key}`, complete, v => v < count);
        break;
      }
      case "arrows":
        count = place("starts");
        if (place("ends") !== count) refuse(path, "one end per arrow start", `${p.ends.count} for ${count}`);
        break;
      case "box":
        p.corner = points([p.corner], `${path}.corner`);
        if (Math.abs(determinant(p.edges)) < 1e-12) refuse(`${path}.edges`, "nonsingular box edges");
        break;
      case "ellipsoid":
        p.center = points([p.center], `${path}.center`);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(dot(p.axes[i], p.axes[j]) - Number(i === j)) > 1e-6) refuse(`${path}.axes`, "orthonormal Cartesian unit axes");
        break;
      case "labels":
        setting(p.leader, SWITCH, `${path}.leader`); setting(p.halo, COLOR, `${path}.halo`); setting(p.haloWidth, COUNT, `${path}.haloWidth`);
        if (!Array.isArray(p.entries)) refuse(`${path}.entries`, "a list of texts with their places; one of every frame goes in the data of perFrame");
        p.entries.forEach((entry: any, index: number) => { if (typeof entry?.text !== "string" || !entry.at) refuse(`${path}.entries.${index}`, "a text and where it stands, { at, text }", JSON.stringify(entry)); });
        // An entry on another element has no anchor of its own; its place in the column is never read.
        p.anchors = points(p.entries.map((entry: any) => entry.at.element === undefined ? entry.at : { cartesian: [0, 0, 0] }), `${path}.entries`);
        break;
      case "field-surface": p.field = field(p.field, `${path}.field`); break;
    }
    join(p);
    if (p.paint) p.paint = paint(p.paint, count, `${path}.paint`);
    return p;
  };
  const field = (input: any, path: string): any => {
    const f = { ...input }, total = f.shape.reduce((a: number, b: number) => a * b, 1);
    setting(f.level, NUMBER, `${path}.level`);
    f.values = column(f.values, held, `${path}.values`);
    if (!Number.isSafeInteger(total) || f.values.length !== total) refuse(`${path}.values`, `grid shape product samples, ${f.shape.join(" x ")} = ${total}`, f.values.length);
    if (f.kind !== "labelled") return f;
    f.labels = column(f.labels, held, `${path}.labels`, "index");
    fitting(f.labels, total, `${path}.labels`, "one label per sample");
    const ids = new Set(f.palette.map((v: any) => v.label));
    if (ids.size !== f.palette.length || !every(f.labels, v => !v || ids.has(v))) refuse(`${path}.palette`, "unique palette entries covering nonzero labels");
    if (f.strengths) {
      f.strengths = column(f.strengths, held, `${path}.strengths`);
      fitting(f.strengths, total, `${path}.strengths`, "one strength in [0,1] per sample", v => v >= 0 && v <= 1);
    }
    return f;
  };
  const channel = (input: any, path: string): any => {
    const values = column(input.values, held, `${path}.values`), sites = input.sites ? column(input.sites, held, `${path}.sites`, "index") : null;
    const each = "one value per unique in-range site";
    if (values.length !== (sites?.length ?? context.sites)) refuse(path, each, `${values.length} values for ${sites?.length ?? context.sites} sites`);
    if (sites) {
      fitting(sites, sites.length, path, `${each}, 0 to ${context.sites - 1}`, v => v < context.sites);
      if (new Set(sites).size !== sites.length) refuse(path, each, `${sites.length} sites of which ${new Set(sites).size} differ`);
    }
    if (input.target === "color") {
      if (Boolean(input.mapping) === Boolean(input.palette)) refuse(path, "a mapping or a palette, one of them", input.mapping ? "both" : "neither");
      if (input.mapping) mapping(input.mapping, values, `${path}.mapping`); else palette(input.palette, values, `${path}.palette`);
    }
    if (input.range) {
      input.range.forEach((end: unknown, index: number) => setting(end, NUMBER, `${path}.range.${index}`));
      if (value(input.range[0]) > value(input.range[1])) refuse(`${path}.range`, "an ascending range", `${value(input.range[0])} to ${value(input.range[1])}`);
      input.output.forEach((end: unknown, index: number) => setting(end, input.target === "opacity" ? SHARE : COUNT, `${path}.output.${index}`));
    }
    setting(input.threshold, NUMBER, `${path}.threshold`);
    return { ...input, values, sites };
  };
  return {
    references(description: any): void {
      setting(description.visible, SWITCH, "visible");
      for (const key of ["start", "end", "before", "after"]) setting(description.window?.[key], COUNT, `window.${key}`);
    },
    frame(payload: any, path: string): BoundFrame {
      const ids = new Set<string>();
      const primitives = payload.primitives.map((p: any, i: number) => {
        if (ids.has(p.id)) refuse(`${path}.primitives.${i}.id`, "a unique id in this frame", JSON.stringify(p.id)); ids.add(p.id);
        return primitive(p, `${path}.primitives.${i}`);
      });
      for (const p of primitives) if (p.primitive === "labels") for (const entry of p.entries) if (entry.at.element !== undefined) {
        const target = primitives.find((v: any) => v.id === entry.at.element);
        const length = target?.centers?.count ?? target?.points?.count ?? target?.vertices?.count ?? target?.starts?.count ?? (target ? 1 : 0);
        if (!target || target.primitive === "labels" || entry.at.point >= length) refuse(path, "a label reference to an existing non-label element point", `point ${entry.at.point} of ${JSON.stringify(entry.at.element)}`);
      }
      const atomChannels = (payload.atomChannels ?? []).map((c: any, i: number) => channel(c, `${path}.atomChannels.${i}`));
      exclusive(atomChannels, context.sites, path);
      return { primitives, atomChannels };
    },
  };
}
function every(values: Numeric, test: (value: number) => boolean): boolean {
  for (let index = 0; index < values.length; index++) if (!test(values[index])) return false;
  return true;
}
/** Refuse two channels of one frame that own one target on one site. */
function exclusive(channels: any[], sites: number, path: string): void {
  if (channels.length < 2) return;
  const owned = new Map<string, Uint8Array>();
  for (const channel of channels) {
    const seen = owned.get(channel.target) ?? new Uint8Array(sites); owned.set(channel.target, seen);
    for (let index = 0; index < channel.values.length; index++) {
      const site = channel.sites?.[index] ?? index;
      if (seen[site]++) refuse(`${path}.atomChannels.${channel.target}`, `exclusive ownership of site ${site} within this layer`);
    }
  }
}
