/** Accepted layer contract, user 2026-11-09; see spec/engine/layers.md. */
import { z } from "zod";
import { AtomChannelSchema, ChartSchema, SettingsContributionSchema } from "./presentation";
import { FieldSchema, PrimitiveSchema, SeriesPrimitiveSchema } from "./primitives";
import { EngineApiSchema, IdSchema, NumberSchema, ResourceSchema } from "./values";

export const FramePayloadSchema = z.strictObject({
  primitives: z.array(PrimitiveSchema), atomChannels: z.array(AtomChannelSchema).optional(),
});
export const SeriesPayloadSchema = z.strictObject({
  primitives: z.array(SeriesPrimitiveSchema), atomChannels: z.array(AtomChannelSchema).optional(),
});
export const TimeSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("static"), data: FramePayloadSchema }),
  z.strictObject({ mode: z.literal("perFrame"), frames: z.array(FramePayloadSchema.nullable()).min(1) }),
  z.strictObject({ mode: z.literal("series"), frames: z.array(SeriesPayloadSchema.nullable()).min(1) }),
]);
export const WindowSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("absolute"), start: NumberSchema.min(0), end: NumberSchema.min(0) }),
  z.strictObject({ mode: z.literal("playhead"), before: NumberSchema.min(0).nullable(), after: NumberSchema.min(0).nullable() }),
]);

export const LayerDescriptionSchema = z.strictObject({
  engineApi: EngineApiSchema,
  periodicity: z.enum(["cell", "unwrapped", "none"]),
  time: TimeSchema,
  window: WindowSchema.optional(),
  visible: z.boolean().optional(),
  resources: z.record(IdSchema, ResourceSchema).optional(),
  charts: z.array(ChartSchema).optional(),
  settings: SettingsContributionSchema.optional(),
});

/** Shallow replacement of named top-level members; null deletes optional members. */
export const LayerPatchSchema = z.strictObject({
  engineApi: EngineApiSchema,
  periodicity: LayerDescriptionSchema.shape.periodicity.optional(),
  time: TimeSchema.optional(), window: WindowSchema.nullable().optional(),
  visible: z.boolean().nullable().optional(), resources: LayerDescriptionSchema.shape.resources.unwrap().nullable().optional(),
  charts: z.array(ChartSchema).nullable().optional(), settings: SettingsContributionSchema.nullable().optional(),
});

export const LayerOperationSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("set"), id: IdSchema, description: LayerDescriptionSchema }),
  z.strictObject({ operation: z.literal("update"), id: IdSchema, patch: LayerPatchSchema }),
  z.strictObject({ operation: z.literal("remove"), id: IdSchema }),
]);

export type LayerDescription = z.infer<typeof LayerDescriptionSchema>;
export type LayerPatch = z.infer<typeof LayerPatchSchema>;
export type LayerOperation = z.infer<typeof LayerOperationSchema>;

/** Structural validation only; resource and run-dependent checks are listed in the review. */
export function parseLayerDescription(value: unknown): LayerDescription {
  const result = LayerDescriptionSchema.safeParse(value);
  if (!result.success) throw new Error(`layers: expected a layer description\n${issueText(result.error.issues).join("\n")}`);
  return result.data;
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
    return [`${path}: ${issue.message}${keys}`];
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
