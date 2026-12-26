/** Accepted wire values; project contracts in spec/engine/layers.md, schema review. */
import { z } from "zod";
import { ENGINE_API } from "./migrate";

export const EngineApiSchema = z.literal(ENGINE_API);
export const IdSchema = z.string().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]*$/);
export const NumberSchema = z.number().finite();
export const IndexSchema = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
export const VectorSchema = z.tuple([NumberSchema, NumberSchema, NumberSchema]);
export const ImageSchema = z.tuple([z.int(), z.int(), z.int()]);
export const ShapeSchema = z.tuple([IndexSchema.min(1), IndexSchema.min(1), IndexSchema.min(1)]);
export const ColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/).describe("RGB hex colour, #rrggbb");
export const OpacitySchema = NumberSchema.min(0).max(1);

/** Matches the existing engine Anchor; the three strict shapes cannot overlap. */
export const AnchorSchema = z.union([
  z.strictObject({ site: IndexSchema, image: ImageSchema.optional() }),
  z.strictObject({ fractional: VectorSchema }),
  z.strictObject({ cartesian: VectorSchema }),
]);

/** A declared setting standing where its value would. */
export const SettingReferenceSchema = z.strictObject({ setting: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/) });
export const settable = <T extends z.ZodType>(schema: T) => z.union([schema, SettingReferenceSchema]);

export const ArrayReferenceSchema = z.strictObject({ resource: IdSchema });
/** An array whose first axis is the run's frames, read a frame at a time; only in the `data` of `perFrame`. */
export const FrameArraySchema = z.strictObject({ frames: ArrayReferenceSchema });
const columnOf = <T extends z.ZodType>(value: T) => z.union([z.array(value), ArrayReferenceSchema, FrameArraySchema]);
export const FloatArraySchema = columnOf(NumberSchema);
export const PositiveArraySchema = columnOf(NumberSchema.positive());
export const UnitArraySchema = columnOf(OpacitySchema);
export const IndexArraySchema = columnOf(IndexSchema);
export const IntegerArraySchema = columnOf(z.int());

/** Bulk positions are packed triples; an inline list may mix the three anchor kinds. */
export const AnchorsSchema = z.union([
  z.array(AnchorSchema),
  z.strictObject({ space: z.enum(["fractional", "cartesian"]), values: FloatArraySchema }),
  z.strictObject({ space: z.literal("site"), sites: IndexArraySchema, images: IntegerArraySchema.optional() }),
]);

const resourceFields = {
  dtype: z.enum(["float32", "float64", "int32", "uint32"]),
  shape: z.array(IndexSchema.min(1)).min(1).max(8),
};
const digest = z.string().regex(/^[a-f0-9]{64}$/);
/** Whole groups of four, each letter spelled out: a browser runs out of stack on `(?:[…]{4})*` over some megabytes. */
const BASE64 = /^(?:[A-Za-z0-9+/][A-Za-z0-9+/][A-Za-z0-9+/][A-Za-z0-9+/])*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
/** Raw C-order little-endian arrays. No machine paths or implicit network reads. */
export const ResourceSchema = z.discriminatedUnion("encoding", [
  z.strictObject({
    ...resourceFields, sha256: digest, encoding: z.literal("base64"),
    data: z.string().regex(BASE64),
  }),
  z.strictObject({ ...resourceFields, sha256: digest.optional(), encoding: z.literal("source"), key: IdSchema }),
]);

export const StyleSchema = z.strictObject({
  color: settable(ColorSchema).optional(), opacity: settable(OpacitySchema).optional(),
});
export const RangeSchema = z.tuple([settable(NumberSchema), settable(NumberSchema)]);
/** A map exported by engine/colormaps.ts, or colours evenly spaced from the range's low end to its high end. */
export const ColorScaleSchema = z.union([z.enum(["viridis", "plasma", "turbo"]), z.array(ColorSchema).min(2)]);
export const ColorMappingSchema = z.strictObject({
  map: ColorScaleSchema, range: RangeSchema,
  scale: z.enum(["linear", "log"]),
  window: z.tuple([OpacitySchema, OpacitySchema]).optional(),
});
/** Categories: each value it lists, the colour drawn for it, and its name in the legend. */
export const PaletteSchema = z.array(z.strictObject({ value: NumberSchema, color: ColorSchema, label: z.string().min(1) })).min(1).max(256);
export const LegendSchema = z.strictObject({ label: z.string().min(1), unit: z.string().optional() });
export const PaintSchema = z.union([
  z.strictObject({ values: FloatArraySchema, mapping: ColorMappingSchema, legend: LegendSchema.optional() }),
  z.strictObject({ values: FloatArraySchema, palette: PaletteSchema, legend: LegendSchema.optional() }),
]);

/** JSON Schema is itself JSON data; metaschema checks happen when binding a contribution. */
export const JsonSchemaSchema = z.record(z.string(), z.json()).describe(
  "A draft 2020-12 JSON Schema object; only local $refs. The host checks the metaschema before registration.",
);
