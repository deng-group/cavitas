/** Accepted wire values; project contracts in spec/engine/layers.md, schema review. */
import { z } from "zod";

export const EngineApiSchema = z.literal("0.1.0");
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
  z.strictObject({ site: IndexSchema, image: ImageSchema }),
  z.strictObject({ fractional: VectorSchema }),
  z.strictObject({ cartesian: VectorSchema }),
]);

export const ArrayReferenceSchema = z.strictObject({ resource: IdSchema });
export const FloatArraySchema = z.union([z.array(NumberSchema), ArrayReferenceSchema]);
export const PositiveArraySchema = z.union([z.array(NumberSchema.positive()), ArrayReferenceSchema]);
export const UnitArraySchema = z.union([z.array(OpacitySchema), ArrayReferenceSchema]);
export const IndexArraySchema = z.union([z.array(IndexSchema), ArrayReferenceSchema]);
export const IntegerArraySchema = z.union([z.array(z.int()), ArrayReferenceSchema]);

/** Bulk positions are packed triples; an inline list may mix the three anchor kinds. */
export const AnchorsSchema = z.union([
  z.array(AnchorSchema),
  z.strictObject({ space: z.enum(["fractional", "cartesian"]), values: FloatArraySchema }),
  z.strictObject({ space: z.literal("site"), sites: IndexArraySchema, images: IntegerArraySchema }),
]);

const resourceFields = {
  dtype: z.enum(["float32", "float64", "int32", "uint32"]),
  shape: z.array(IndexSchema.min(1)).min(1).max(8),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
};
/** Raw C-order little-endian arrays. No machine paths or implicit network reads. */
export const ResourceSchema = z.discriminatedUnion("encoding", [
  z.strictObject({
    ...resourceFields, encoding: z.literal("base64"),
    data: z.string().regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
  }),
  z.strictObject({ ...resourceFields, encoding: z.literal("source"), key: IdSchema }),
]);

export const StyleSchema = z.strictObject({
  color: ColorSchema.optional(), opacity: OpacitySchema.optional(),
});
export const RangeSchema = z.tuple([NumberSchema, NumberSchema]);
/** Names are the maps already exported by engine/colormaps.ts. */
export const ColorMappingSchema = z.strictObject({
  map: z.enum(["viridis", "turbo"]), range: RangeSchema,
  scale: z.enum(["linear", "log"]),
  window: z.tuple([OpacitySchema, OpacitySchema]).optional(),
});
export const LegendSchema = z.strictObject({ label: z.string().min(1), unit: z.string().optional() });
export const PaintSchema = z.strictObject({ values: FloatArraySchema, mapping: ColorMappingSchema, legend: LegendSchema.optional() });

/** JSON Schema is itself JSON data; metaschema checks happen when binding a contribution. */
export const JsonSchemaSchema = z.record(z.string(), z.json()).describe(
  "A draft 2020-12 JSON Schema object; only local $refs. The host checks the metaschema before registration.",
);
