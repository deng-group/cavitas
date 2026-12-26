/** Channel/plot/setting payloads; see spec/engine/layers.md. */
import { z } from "zod";
import {
  ColorMappingSchema, ColorSchema, FloatArraySchema, IdSchema, IndexArraySchema, JsonSchemaSchema, LegendSchema,
  NumberSchema, OpacitySchema, PaletteSchema, RangeSchema, settable,
} from "./values";

const channel = { values: FloatArraySchema, sites: IndexArraySchema.optional(), legend: LegendSchema.optional() };
export const AtomChannelSchema = z.discriminatedUnion("target", [
  z.strictObject({ ...channel, target: z.literal("color"), mapping: ColorMappingSchema.optional(), palette: PaletteSchema.optional() }),
  z.strictObject({
    ...channel, target: z.literal("size"), range: RangeSchema,
    output: z.tuple([settable(NumberSchema.min(0)), settable(NumberSchema.min(0))]),
  }),
  z.strictObject({ ...channel, target: z.literal("opacity"), range: RangeSchema, output: z.tuple([settable(OpacitySchema), settable(OpacitySchema)]) }),
  z.strictObject({ ...channel, target: z.literal("visibility"), threshold: settable(NumberSchema) }),
]);

const ChartPointsSchema = z.array(z.strictObject({ x: NumberSchema, y: NumberSchema.nullable() })).min(1);
/**
 * A plot on the page of the feature that draws the layer: one line through `points`, or several in `lines`, each with a name and at the same `x`. `x` rises from point to point, and `y: null` leaves a gap.
 * Point `i` belongs to frame `i`, or to `frames[i]`: a mark follows the playhead along the first line, and a click goes to the frame. With `frames: null` the points belong to no frame, and there may be any number.
 * With `bars`, each of `points` is a bar from zero, centred on its `x` and as wide as the way to the next: a histogram, which belongs to no frame.
 */
export const ChartSchema = z.strictObject({
  id: IdSchema, label: z.string().min(1), xLabel: z.string(), yLabel: z.string(), unit: z.string().optional(),
  points: ChartPointsSchema.optional(),
  lines: z.array(z.strictObject({ label: z.string().min(1), color: ColorSchema.optional(), points: ChartPointsSchema })).min(1).optional(),
  bars: z.boolean().optional(),
  frames: FloatArraySchema.nullable().optional(),
});

export const SettingsContributionSchema = z.strictObject({
  namespace: z.string().regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/),
  schema: JsonSchemaSchema, values: z.record(z.string(), z.json()),
});
