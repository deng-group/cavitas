/** Channel/plot/setting payloads; see spec/engine/layers.md, schema review. */
import { z } from "zod";
import {
  ColorMappingSchema, FloatArraySchema, IdSchema, IndexArraySchema, JsonSchemaSchema, LegendSchema,
  NumberSchema, OpacitySchema, RangeSchema,
} from "./values";

const channel = { values: FloatArraySchema, sites: IndexArraySchema.optional(), legend: LegendSchema.optional() };
export const AtomChannelSchema = z.discriminatedUnion("target", [
  z.strictObject({ ...channel, target: z.literal("color"), mapping: ColorMappingSchema }),
  z.strictObject({
    ...channel, target: z.literal("size"), range: RangeSchema,
    output: z.tuple([NumberSchema.min(0), NumberSchema.min(0)]),
  }),
  z.strictObject({ ...channel, target: z.literal("opacity"), range: RangeSchema, output: z.tuple([OpacitySchema, OpacitySchema]) }),
  z.strictObject({ ...channel, target: z.literal("visibility"), threshold: NumberSchema }),
]);

/** points[i] belongs to frames[i], or frame i when frames is absent. No second plotter. */
export const ChartSchema = z.strictObject({
  id: IdSchema, label: z.string().min(1), xLabel: z.string(), yLabel: z.string(), unit: z.string().optional(),
  points: z.array(z.strictObject({ x: NumberSchema, y: NumberSchema.nullable() })).min(1),
  frames: FloatArraySchema.optional(),
});

export const SettingsContributionSchema = z.strictObject({
  namespace: z.string().regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/),
  schema: JsonSchemaSchema, values: z.record(z.string(), z.json()),
});
