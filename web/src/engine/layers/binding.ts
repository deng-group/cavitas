/** Run-dependent acceptance, outside presentation. Contract: spec/engine/layers.md. */
import Ajv2020 from "ajv/dist/2020";
import type { Source } from "../../core/source-types";
import type { Anchor } from "../marker-types";
import { IdSchema } from "./values";
import { correspondence } from "../correspondence";
import type { Vec3 } from "../../types";
import { parseLayerDescription, type LayerDescription } from "./schema";
import { column, resources, refuse, type ResolvedResources, type Numeric } from "./resources";

export interface LayerContext { sites: number; frames: number; source?: Source; reservedSettings?: string[] }
export interface BoundLayer { description: LayerDescription; resources: ResolvedResources; frames: (BoundFrame | null)[] }
export interface BoundFrame { primitives: any[]; atomChannels: any[] }
export function checkJsonSchema(schema: any, values: unknown, path: string): void {
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false });
  const inspect = (value: any) => {
    if (!value || typeof value !== "object") return;
    for (const key of ["$ref", "$dynamicRef"]) if (typeof value[key] === "string" && !value[key].startsWith("#")) refuse(path, "local JSON Schema references only");
    Object.values(value).forEach(inspect);
  };
  inspect(schema);
  if (schema.$schema && schema.$schema !== "https://json-schema.org/draft/2020-12/schema") refuse(path, "draft 2020-12 JSON Schema");
  if (!ajv.validateSchema(schema)) refuse(path, ajv.errorsText());
  const validate = ajv.compile(schema);
  if (!validate(values)) refuse(`${path}.values`, ajv.errorsText(validate.errors));
}
export function anchors(value: any, held: ResolvedResources, path: string, sites: number): Anchor[] {
  let result: Anchor[];
  if (Array.isArray(value)) result = value;
  else if (value.space === "site") {
    const ids = column(value.sites, held, `${path}.sites`, "index"), images = column(value.images, held, `${path}.images`, "image");
    if (images.length !== ids.length * 3) refuse(path, "one image triple per site");
    result = Array.from(ids, (site, i) => ({ site, image: Array.from(images.slice(i * 3, i * 3 + 3)) as [number, number, number] }));
  } else {
    const numbers = column(value.values, held, `${path}.values`);
    if (numbers.length % 3) refuse(path, "packed coordinate triples");
    result = Array.from({ length: numbers.length / 3 }, (_, i) => ({ [value.space]: Array.from(numbers.slice(i * 3, i * 3 + 3)) })) as Anchor[];
  }
  result.forEach((a, i) => { if ("site" in a && a.site >= sites) refuse(`${path}.${i}.site`, `a site from 0 to ${sites - 1}`); });
  return result;
}
const dot = (a: number[], b: number[]) => a.reduce((v, x, i) => v + x * b[i], 0);
const determinant = (a: number[][]) => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
function ordered(values: ArrayLike<number>, path: string, strict = false): void {
  for (let i = 1; i < values.length; i++) if (strict ? values[i] <= values[i - 1] : values[i] < values[i - 1]) refuse(path, strict ? "strictly increasing values" : "nondecreasing values");
}
function mapping(mapping: any, values: ArrayLike<number>, path: string): void {
  if (mapping.range[0] > mapping.range[1]) refuse(`${path}.range`, "an ascending range");
  if (mapping.window && mapping.window[0] > mapping.window[1]) refuse(`${path}.window`, "an ascending window");
  if (mapping.scale === "log" && (mapping.range.some((v: number) => v <= 0) || Array.from(values).some(v => v <= 0))) refuse(path, "positive log range and values");
}
function preparePrimitive(input: any, held: ResolvedResources, path: string, context: LayerContext): any {
  const p = { ...input };
  const points = (key: string) => p[key] = anchors(p[key], held, `${path}.${key}`, context.sites);
  const numbers = (key: string, kind: "float" | "index" = "float") => p[key] = column(p[key], held, `${path}.${key}`, kind);
  let count = 1;
  switch (p.primitive) {
    case "spheres": {
      count = points("centers").length;
      if (typeof p.radii !== "number") {
        const radii = numbers("radii");
        if (radii.length !== count || Array.from(radii).some(v => v <= 0)) refuse(`${path}.radii`, "one positive radius per center");
      }
      break;
    }
    case "tube": {
      count = points("points").length;
      if (count < 2) refuse(`${path}.points`, "at least two points");
      if (p.sampleFrames) {
        const times = numbers("sampleFrames");
        if (times.length !== count || Array.from(times).some(v => v < 0 || v > context.frames - 1)) refuse(`${path}.sampleFrames`, "one in-range frame per point");
        ordered(times, `${path}.sampleFrames`, true);
      }
      break;
    }
    case "lines": case "mesh": {
      const mesh = p.primitive === "mesh", key = mesh ? "vertices" : "points";
      count = points(key).length;
      const indices = numbers(mesh ? "triangles" : "segments", "index");
      if (indices.length % (mesh ? 3 : 2) || Array.from(indices).some(v => v >= count)) refuse(path, "complete in-range triangle/segment indices");
      break;
    }
    case "arrows":
      count = points("starts").length;
      if (points("ends").length !== count) refuse(path, "one end per arrow start");
      break;
    case "box":
      anchors([p.corner], held, `${path}.corner`, context.sites);
      if (Math.abs(determinant(p.edges)) < 1e-12) refuse(`${path}.edges`, "nonsingular box edges");
      break;
    case "ellipsoid":
      anchors([p.center], held, `${path}.center`, context.sites);
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (Math.abs(dot(p.axes[i], p.axes[j]) - Number(i === j)) > 1e-6) refuse(`${path}.axes`, "orthonormal Cartesian unit axes");
      break;
    case "labels":
      p.entries.forEach((entry: any, i: number) => { if (!entry.at.element) anchors([entry.at], held, `${path}.entries.${i}.at`, context.sites); });
      break;
    case "field-surface": {
      p.field = { ...p.field }; const f = p.field, total = f.shape.reduce((a: number, b: number) => a * b, 1);
      f.values = column(f.values, held, `${path}.field.values`);
      if (!Number.isSafeInteger(total) || f.values.length !== total) refuse(`${path}.field.values`, "grid shape product samples");
      if (f.kind === "labelled") {
        f.labels = column(f.labels, held, `${path}.field.labels`, "index");
        if (f.labels.length !== total) refuse(`${path}.field.labels`, "one label per sample");
        const ids = new Set(f.palette.map((v: any) => v.label));
        if (ids.size !== f.palette.length || Array.from(f.labels as Numeric).some(v => v && !ids.has(v))) refuse(`${path}.field.palette`, "unique palette entries covering nonzero labels");
        if (f.strengths) {
          f.strengths = column(f.strengths, held, `${path}.field.strengths`);
          if (f.strengths.length !== total || Array.from(f.strengths as Numeric).some(v => v < 0 || v > 1)) refuse(`${path}.field.strengths`, "one strength in [0,1] per sample");
        }
      }
      break;
    }
  }
  if (p.paint) {
    const values = column(p.paint.values, held, `${path}.paint.values`);
    if (values.length !== count) refuse(`${path}.paint.values`, "one value per point/center/vertex");
    mapping(p.paint.mapping, values, `${path}.paint.mapping`); p.paint = { ...p.paint, values };
  }
  return p;
}
export async function bindLayer(value: unknown, context: LayerContext, signal = new AbortController().signal): Promise<BoundLayer> {
  const description = parseLayerDescription(value), held = await resources(description, context.source, signal);
  const time = description.time;
  if (time.mode !== "static" && time.frames.length !== context.frames) refuse("time.frames", `${context.frames} chronological entries`);
  if (description.window?.mode === "absolute" && description.window.start > description.window.end) refuse("window", "start <= end");
  const source = time.mode === "static" ? [time.data] : time.frames;
  const used = new Set<string>();
  const frames: (BoundFrame | null)[] = source.map((frame, index) => {
    if (!frame) return null;
    const path = time.mode === "static" ? "time.data" : `time.frames.${index}`;
    const ids = new Set<string>();
    const primitives = frame.primitives.map((p, i) => {
      if (ids.has(p.id)) refuse(`${path}.primitives.${i}.id`, "a unique id in this frame"); ids.add(p.id);
      return preparePrimitive(p, held, `${path}.primitives.${i}`, context);
    });
    for (const p of primitives) if (p.primitive === "labels") for (const entry of p.entries) if (entry.at.element) {
      const target = primitives.find(v => v.id === entry.at.element);
      const length = target?.centers?.length ?? target?.points?.length ?? target?.vertices?.length ?? target?.starts?.length ?? (target ? 1 : 0);
      if (!target || target.primitive === "labels" || entry.at.point >= length) refuse(path, "a label reference to an existing non-label element point");
    }
    if (time.mode === "series") {
      const previous = index ? source[index - 1]?.primitives : [];
      for (const p of primitives) {
        if (new Set(p.parents).size !== p.parents.length || (!index && p.parents.length)) refuse(`${path}.${p.id}.parents`, "unique parents in the preceding chronological frame");
        if (previous && p.parents.some((id: string) => !previous.some(v => v.id === id))) refuse(`${path}.${p.id}.parents`, "ids in the preceding chronological frame");
        const siblings = primitives.filter(q => q.parents.includes(p.parents[0]));
        const continues = p.parents.length === 1 && siblings.length === 1;
        if (continues && p.id !== p.parents[0]) refuse(`${path}.${p.id}.id`, "the parent's id for a continuation");
        if (!continues && used.has(p.id)) refuse(`${path}.${p.id}.id`, "a fresh identity for births, splits and merges");
      }
    }
    primitives.forEach(p => used.add(p.id));
    const atomChannels = (frame.atomChannels ?? []).map((c, i) => {
      const values = column(c.values, held, `${path}.atomChannels.${i}.values`);
      const sites = c.sites ? column(c.sites, held, `${path}.atomChannels.${i}.sites`, "index") : null;
      if (values.length !== (sites?.length ?? context.sites) || sites && (new Set(sites).size !== sites.length || Array.from(sites).some(v => v >= context.sites))) refuse(`${path}.atomChannels.${i}`, "one value per unique in-range site");
      if ("mapping" in c) mapping(c.mapping, values, `${path}.atomChannels.${i}.mapping`);
      if ("range" in c && c.range[0] > c.range[1]) refuse(`${path}.atomChannels.${i}.range`, "an ascending range");
      return { ...c, values, sites };
    });
    const targets = new Map<string, Set<number>>();
    for (const c of atomChannels) {
      const seen = targets.get(c.target) ?? new Set<number>(); targets.set(c.target, seen);
      for (let i = 0; i < c.values.length; i++) {
        const site = c.sites?.[i] ?? i;
        if (seen.has(site)) refuse(`${path}.atomChannels.${c.target}`, `exclusive ownership of site ${site} within this layer`);
        seen.add(site);
      }
    }
    return { primitives, atomChannels };
  });
  const chartIds = new Set<string>();
  if (time.mode === "series") for (let i = 1; i < frames.length; i++) {
    const previous = frames[i - 1], next = frames[i]; if (!previous || !next) continue;
    const linked = correspondence(previous.primitives.map(p => ({ id: p.id, parents: p.parents, position: [0, 0, 0] as Vec3 })),
      next.primitives.map(p => ({ ...p, position: [0, 0, 0] as Vec3 })), { distanceLimit: 0,
        rule: () => next.primitives.flatMap(p => p.parents.map((id: string) => [id, p.id] as const)) });
    next.primitives = linked.map(({ position: _position, ...p }) => p);
  }
  for (const chart of description.charts ?? []) {
    if (chartIds.has(chart.id)) refuse("charts.id", "unique chart ids"); chartIds.add(chart.id);
    ordered(chart.points.map(p => p.x), `charts.${chart.id}.points.x`, true);
    const times = chart.frames ? column(chart.frames, held, `charts.${chart.id}.frames`) : chart.points.map((_, i) => i);
    if (times.length !== chart.points.length || Array.from(times).some(v => v < 0 || v >= context.frames)) refuse(`charts.${chart.id}.frames`, "one in-range frame per point");
    ordered(times, `charts.${chart.id}.frames`, true);
  }
  if (description.settings) {
    const { schema, values, namespace } = description.settings;
    if (schema.type !== "object") refuse("settings.schema.type", "object");
    checkJsonSchema(schema, values, "settings.schema");
    const names = new Set(context.reservedSettings ?? []);
    for (const [name, definition] of Object.entries(schema.properties as Record<string, any> ?? {})) {
      if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) refuse(`settings.${name}`, "a registry identifier");
      for (const key of ["label", "help", "scope", "place"]) if (typeof definition[key] !== "string") refuse(`settings.${name}.${key}`, "registry metadata");
      const key = `${namespace}.${name}`.replaceAll(".", "_").replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
      if (names.has(key)) refuse(`settings.${name}`, "a unique normalized keyword"); names.add(key);
    }
  }
  signal.throwIfAborted(); return { description, resources: held, frames };
}
export function checkLayerId(id: string): void { if (!IdSchema.safeParse(id).success) refuse("id", "a nonempty layer identifier"); }
