/** The checks a layer's settings, charts and references need beside the schema. Contract: spec/engine/layers.md. */
import { z } from "zod";
import { column, fitting, refuse, type Numeric } from "./resources";

/** Keywords that hold a number, which reading a schema does not look at. */
const NUMBERS = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf", "minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties"];

/** Read by zod and not compiled into a function: the app, and a site that lets no text become code, refuse a compiled one. */
export function checkJsonSchema(schema: any, values: unknown, path: string): void {
  const inspect = (value: any) => {
    if (!value || typeof value !== "object") return;
    for (const key of ["$ref", "$dynamicRef"]) if (typeof value[key] === "string" && !value[key].startsWith("#")) refuse(path, "local JSON Schema references only");
    if (typeof value.type === "string") for (const key of NUMBERS) if (value[key] !== undefined && typeof value[key] !== "number") refuse(`${path}.${key}`, "a number", JSON.stringify(value[key]));
    Object.values(value).forEach(inspect);
  };
  inspect(schema);
  if (schema.$schema && schema.$schema !== "https://json-schema.org/draft/2020-12/schema") refuse(path, "draft 2020-12 JSON Schema");
  let reader: z.ZodType;
  try {
    reader = z.fromJSONSchema(schema);
  } catch (error) {
    refuse(path, `a JSON Schema this viewer reads (${(error as Error).message})`);
  }
  const read = reader.safeParse(values);
  if (!read.success) refuse(`${path}.values`, z.prettifyError(read.error));
}
export function ordered(values: ArrayLike<number>, path: string, strict = false, from = 0, to = values.length): void {
  for (let i = from + 1; i < to; i++) if (strict ? values[i] <= values[i - 1] : values[i] < values[i - 1]) refuse(path, strict ? "strictly increasing values" : "nondecreasing values", `${values[i - 1]} then ${values[i]}`);
}
/** A setting as the registry names it for Python and the command line. */
export const settingKeyword = (namespace: string, name: string): string => `${namespace}.${name}`.replaceAll(".", "_").replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);

export function checkSettings({ schema, values, namespace }: { schema: any; values: any; namespace: string }, reserved: readonly string[]): void {
  if (schema.type !== "object") refuse("settings.schema.type", "object");
  checkJsonSchema(schema, values, "settings.schema");
  const names = new Set(reserved);
  for (const [name, definition] of Object.entries(schema.properties as Record<string, any> ?? {})) {
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) refuse(`settings.${name}`, "a registry identifier");
    if (typeof definition.label !== "string") refuse(`settings.${name}.label`, "the name its row shows");
    if (definition.default === undefined && values[name] === undefined) refuse(`settings.${name}.default`, "a value to start from");
    const key = settingKeyword(namespace, name);
    if (names.has(key)) refuse(`settings.${name}`, "a unique normalized keyword"); names.add(key);
  }
}
export function checkCharts(charts: readonly any[], held: ReadonlyMap<string, Numeric>, frames: number): void {
  const ids = new Set<string>();
  for (const chart of charts) {
    if (ids.has(chart.id)) refuse("charts.id", "unique chart ids", JSON.stringify(chart.id)); ids.add(chart.id);
    const at = `charts.${chart.id}`;
    if (!chart.points === !chart.lines || chart.bars && !chart.points) refuse(at, chart.bars ? "points for its bars" : "points for one line, or lines for several", chart.points ? "both" : chart.lines ? "lines" : "neither");
    const xs: number[] = (chart.points ?? chart.lines[0].points).map((p: any) => p.x);
    ordered(xs, `${at}.points.x`, true);
    for (const line of chart.lines ?? []) if (line.points.length !== xs.length || line.points.some((p: any, i: number) => p.x !== xs[i])) refuse(`${at}.lines`, `every line at the same x; ${JSON.stringify(line.label)} is not at those of the first`);
    if (chart.bars && chart.frames) refuse(`${at}.frames`, "none: bars belong to no frame");
    if (chart.bars || chart.frames === null) continue;
    const times = chart.frames ? column(chart.frames, held, `${at}.frames`) : xs.map((_, i) => i);
    fitting(times, xs.length, `${at}.frames`, `one in-range frame per point, 0 to ${frames - 1}, or null where they belong to none`, v => v >= 0 && v < frames);
    ordered(times, `charts.${chart.id}.frames`, true);
  }
}
