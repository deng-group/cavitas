/** The layer contract; see spec/engine/layers.md. */
import { z } from "zod";
import { AtomChannelSchema, ChartSchema, SettingsContributionSchema } from "./presentation";
import { FieldSchema, PrimitiveSchema, SeriesPrimitiveSchema } from "./primitives";
import { attached, detached, type LayerInput } from "./arrays";
import { migrate } from "./migrate";
import { EngineApiSchema, IdSchema, NumberSchema, ResourceSchema, settable } from "./values";

export const FramePayloadSchema = z.strictObject({
  primitives: z.array(PrimitiveSchema), atomChannels: z.array(AtomChannelSchema).optional(),
});
export const SeriesPayloadSchema = z.strictObject({
  primitives: z.array(SeriesPrimitiveSchema), atomChannels: z.array(AtomChannelSchema).optional(),
});
export const TimeSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("static"), data: FramePayloadSchema }),
  /** `frames` holds a payload a frame; `data` holds one, some of whose arrays have the run's frames as their first axis. */
  z.strictObject({ mode: z.literal("perFrame"), frames: z.array(FramePayloadSchema.nullable()).min(1).optional(), data: FramePayloadSchema.optional() }),
  z.strictObject({ mode: z.literal("series"), frames: z.array(SeriesPayloadSchema.nullable()).min(1) }),
]);
const span = settable(NumberSchema.min(0));
export const WindowSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("absolute"), start: span, end: span }),
  z.strictObject({ mode: z.literal("playhead"), before: span.nullable(), after: span.nullable() }),
]);

export const LayerDescriptionSchema = z.strictObject({
  engineApi: EngineApiSchema,
  periodicity: z.enum(["cell", "unwrapped", "none"]),
  time: TimeSchema,
  window: WindowSchema.optional(),
  visible: settable(z.boolean()).optional(),
  resources: z.record(IdSchema, ResourceSchema).optional(),
  charts: z.array(ChartSchema).optional(),
  settings: SettingsContributionSchema.optional(),
});

/** What `update` takes: any members of a description, each put in place of the one there is; null takes an optional one away. */
export const LayerPatchSchema = z.strictObject({
  engineApi: EngineApiSchema,
  periodicity: LayerDescriptionSchema.shape.periodicity.optional(),
  time: TimeSchema.optional(), window: WindowSchema.nullable().optional(),
  visible: settable(z.boolean()).nullable().optional(), resources: LayerDescriptionSchema.shape.resources.unwrap().nullable().optional(),
  charts: z.array(ChartSchema).nullable().optional(), settings: SettingsContributionSchema.nullable().optional(),
});

export const LayerOperationSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("set"), id: IdSchema, description: LayerDescriptionSchema }),
  z.strictObject({ operation: z.literal("update"), id: IdSchema, patch: LayerPatchSchema }),
  z.strictObject({ operation: z.literal("remove"), id: IdSchema }),
]);

/** A description as it is written: lists, and arrays as named resources. */
export type WireDescription = z.infer<typeof LayerDescriptionSchema>;
/** A description as it is given and held: a typed array may stand wherever a list may. */
export type LayerDescription = LayerInput<WireDescription>;
export type LayerPatch = LayerInput<z.infer<typeof LayerPatchSchema>>;
export type LayerOperation = z.infer<typeof LayerOperationSchema>;

/** Structural validation only; binding.ts checks what needs the run or the arrays. Arrays are lifted out before the schema looks, and put back. */
function parse<T>(schema: z.ZodType, value: unknown, what: string): T {
  const { skeleton, arrays } = detached(migrate(value)), result = schema.safeParse(skeleton, { reportInput: true });
  if (!result.success) throw new Error(`layers: expected a layer ${what}\n${issueText(result.error.issues).join("\n")}`);
  return attached(result.data, arrays) as T;
}
export const parseLayerDescription = (value: unknown): LayerDescription => parse(LayerDescriptionSchema, value, "description");
export const parseLayerPatch = (value: unknown): LayerPatch => parse(LayerPatchSchema, value, "patch");
/** An operation from the agent channel, its description or patch converted from an older engine's. */
export function parseLayerOperation(value: any): LayerOperation {
  const converted = value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, field]) => [key, key === "description" || key === "patch" ? migrate(field) : field])) : value;
  return LayerOperationSchema.parse(converted);
}

function issueText(issues: z.ZodError["issues"], prefix: PropertyKey[] = []): string[] {
  return issues.flatMap(issue => {
    const parts = [...prefix, ...issue.path];
    if (issue.code === "invalid_union" && issue.errors.length) {
      return issue.errors.flatMap(branch => issueText(branch, parts));
    }
    const path = parts.length ? parts.join(".") : "description";
    const keys = issue.code === "unrecognized_keys" ? ` (${issue.keys.join(", ")})` : "";
    if (issue.code === "invalid_union") {
      const choices = alternatives(parts);
      if (choices.length) return [`${path}: expected ${choices.join(" | ")}`];
    }
    const { input } = issue as { input?: unknown }, got = keys || input === null || typeof input === "object" || input === undefined || issue.message.includes("received") ? "" : `, not ${JSON.stringify(input)}`;
    return [`${path}: ${issue.message}${keys}${got}`];
  });
}

function alternatives(parts: PropertyKey[]): string[] {
  switch (parts.at(-1)) {
    case "primitive": return PrimitiveSchema.options.map(option => option.shape.primitive.value);
    case "kind": return FieldSchema.options.map(option => option.shape.kind.value);
    case "target": return AtomChannelSchema.options.map(option => option.shape.target.value);
    case "encoding": return ResourceSchema.options.map(option => option.shape.encoding.value);
    case "mode": {
      const variants = parts.includes("window") ? WindowSchema.options : TimeSchema.options;
      return variants.map(option => option.shape.mode.value);
    }
    default: return [];
  }
}
