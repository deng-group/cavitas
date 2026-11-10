/** Vocabulary: https://molstar.org/mol-view-spec-docs/primitives/ (reviewed 2026-11-09).
 * Plurals, anchors and field-surface follow spec/engine/layers.md, not the MVS grammar.
 */
import { z } from "zod";
import {
  AnchorSchema, AnchorsSchema, ColorSchema, FloatArraySchema, IdSchema, IndexArraySchema,
  IndexSchema, NumberSchema, OpacitySchema, PaintSchema, PositiveArraySchema, ShapeSchema, StyleSchema,
  UnitArraySchema, VectorSchema,
} from "./values";

const common = { id: IdSchema, style: StyleSchema.optional() };
const sphere = z.strictObject({
  ...common, primitive: z.literal("spheres"), centers: AnchorsSchema,
  radii: z.union([NumberSchema.positive(), PositiveArraySchema]), paint: PaintSchema.optional(),
});
const tube = z.strictObject({
  ...common, primitive: z.literal("tube"), points: AnchorsSchema, radius: NumberSchema.positive(),
  sampleFrames: FloatArraySchema.optional(), paint: PaintSchema.optional(),
});
const lines = z.strictObject({
  ...common, primitive: z.literal("lines"), points: AnchorsSchema,
  segments: IndexArraySchema, width: NumberSchema.positive(),
});
const arrows = z.strictObject({
  ...common, primitive: z.literal("arrows"), starts: AnchorsSchema, ends: AnchorsSchema,
  radius: NumberSchema.positive(), headLength: NumberSchema.positive(), headRadius: NumberSchema.positive(),
});
const labelTarget = z.union([
  AnchorSchema,
  z.strictObject({ element: IdSchema, point: IndexSchema }),
]);
const labels = z.strictObject({
  ...common, primitive: z.literal("labels"),
  entries: z.array(z.strictObject({ at: labelTarget, text: z.string() })),
  size: NumberSchema.positive(), leader: z.boolean(),
  halo: ColorSchema.nullable().optional(), haloWidth: NumberSchema.min(0).optional(),
});
const mesh = z.strictObject({
  ...common, primitive: z.literal("mesh"), vertices: AnchorsSchema, triangles: IndexArraySchema,
  paint: PaintSchema.optional(),
});
const box = z.strictObject({
  ...common, primitive: z.literal("box"), corner: AnchorSchema,
  edges: z.tuple([VectorSchema, VectorSchema, VectorSchema]),
  space: z.enum(["fractional", "cartesian"]),
});
const ellipsoid = z.strictObject({
  ...common, primitive: z.literal("ellipsoid"), center: AnchorSchema,
  axes: z.tuple([VectorSchema, VectorSchema, VectorSchema]),
  radii: z.tuple([NumberSchema.positive(), NumberSchema.positive(), NumberSchema.positive()]),
});
const grid = { shape: ShapeSchema, values: FloatArraySchema, level: NumberSchema };
export const FieldSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...grid, kind: z.literal("scalar") }),
  z.strictObject({
    ...grid, kind: z.literal("labelled"), labels: IndexArraySchema, strengths: UnitArraySchema.optional(),
    palette: z.array(z.strictObject({ label: IndexSchema.min(1), color: ColorSchema, opacity: OpacitySchema })),
  }),
]);
const fieldSurface = z.strictObject({ ...common, primitive: z.literal("field-surface"), field: FieldSchema });

const primitives = [sphere, tube, lines, arrows, labels, mesh, box, ellipsoid, fieldSurface] as const;
export const PrimitiveSchema = z.discriminatedUnion("primitive", primitives);
/** Parents are mandatory only for chronological series, including an empty birth list. */
export const SeriesPrimitiveSchema = z.discriminatedUnion("primitive", [
  sphere.extend({ parents: z.array(IdSchema) }), tube.extend({ parents: z.array(IdSchema) }),
  lines.extend({ parents: z.array(IdSchema) }), arrows.extend({ parents: z.array(IdSchema) }),
  labels.extend({ parents: z.array(IdSchema) }), mesh.extend({ parents: z.array(IdSchema) }),
  box.extend({ parents: z.array(IdSchema) }), ellipsoid.extend({ parents: z.array(IdSchema) }),
  fieldSurface.extend({ parents: z.array(IdSchema) }),
]);
export type LayerPrimitive = z.infer<typeof PrimitiveSchema>;
