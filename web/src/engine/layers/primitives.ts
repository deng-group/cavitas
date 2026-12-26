/** Vocabulary: https://molstar.org/mol-view-spec-docs/primitives/ (reviewed 2026-11-09).
 * Plurals, anchors and field-surface follow spec/engine/layers.md, not the MVS grammar.
 */
import { z } from "zod";
import {
  AnchorSchema, AnchorsSchema, ArrayReferenceSchema, ColorSchema, FloatArraySchema, IdSchema, IndexArraySchema,
  IndexSchema, NumberSchema, OpacitySchema, PaintSchema, PositiveArraySchema, ShapeSchema, StyleSchema,
  settable, UnitArraySchema, VectorSchema,
} from "./values";

const common = { id: IdSchema, style: StyleSchema.optional() };
const LengthSchema = settable(NumberSchema.positive());
const sphere = z.strictObject({
  ...common, primitive: z.literal("spheres"), centers: AnchorsSchema,
  radii: z.union([LengthSchema, PositiveArraySchema]), paint: PaintSchema.optional(),
});
const tube = z.strictObject({
  ...common, primitive: z.literal("tube"), points: AnchorsSchema, radius: LengthSchema,
  /** The first point of each path, where one tube holds several. */
  paths: IndexArraySchema.optional(),
  sampleFrames: FloatArraySchema.optional(), paint: PaintSchema.optional(),
});
/** Two lengths a point: what the stretch after it begins and ends with. */
const TapersSchema = z.union([LengthSchema, PositiveArraySchema]);
const ribbon = z.strictObject({
  ...common, primitive: z.literal("ribbon"), points: AnchorsSchema,
  /** A point beside each stretch, towards which its wide side lies. */
  guides: AnchorsSchema,
  paths: IndexArraySchema.optional(), widths: TapersSchema, thicknesses: TapersSchema,
  /** 1 for a stretch with flat faces and square edges, 0 for a round one. */
  square: IndexArraySchema.optional(),
  /** How far each point is drawn towards the middle of itself and its neighbours. */
  smooth: UnitArraySchema.optional(), paint: PaintSchema.optional(),
});
const lines = z.strictObject({
  ...common, primitive: z.literal("lines"), points: AnchorsSchema,
  segments: IndexArraySchema, width: LengthSchema, paint: PaintSchema.optional(),
});
const arrows = z.strictObject({
  ...common, primitive: z.literal("arrows"), starts: AnchorsSchema, ends: AnchorsSchema,
  radius: LengthSchema, headLength: LengthSchema, headRadius: LengthSchema, paint: PaintSchema.optional(),
});
const labelTarget = z.union([
  AnchorSchema,
  z.strictObject({ element: IdSchema, point: IndexSchema }),
]);
/** One text and where it stands: at a place, or at a point of another shape of the layer. */
export const LabelEntrySchema = z.strictObject({ at: labelTarget, text: z.string() });
const labels = z.strictObject({
  ...common, primitive: z.literal("labels"),
  /** One a text; or every frame's, a list a frame, which JavaScript may give as a function of the frame. */
  entries: z.union([z.array(LabelEntrySchema), z.strictObject({ frames: z.union([z.array(z.array(LabelEntrySchema)), ArrayReferenceSchema]) })]),
  size: LengthSchema, leader: settable(z.boolean()),
  halo: settable(ColorSchema).nullable().optional(), haloWidth: settable(NumberSchema.min(0)).optional(),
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
const grid = { shape: ShapeSchema, values: FloatArraySchema, level: settable(NumberSchema) };
export const FieldSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...grid, kind: z.literal("scalar") }),
  z.strictObject({
    ...grid, kind: z.literal("labelled"), labels: IndexArraySchema, strengths: UnitArraySchema.optional(),
    palette: z.array(z.strictObject({ label: IndexSchema.min(1), color: ColorSchema, opacity: OpacitySchema })),
  }),
]);
const fieldSurface = z.strictObject({ ...common, primitive: z.literal("field-surface"), field: FieldSchema });

const primitives = [sphere, tube, ribbon, lines, arrows, labels, mesh, box, ellipsoid, fieldSurface] as const;
export const PrimitiveSchema = z.discriminatedUnion("primitive", primitives);
/** Parents are mandatory only for chronological series, including an empty birth list. */
export const SeriesPrimitiveSchema = z.discriminatedUnion("primitive", [
  sphere.extend({ parents: z.array(IdSchema) }), tube.extend({ parents: z.array(IdSchema) }), ribbon.extend({ parents: z.array(IdSchema) }),
  lines.extend({ parents: z.array(IdSchema) }), arrows.extend({ parents: z.array(IdSchema) }),
  labels.extend({ parents: z.array(IdSchema) }), mesh.extend({ parents: z.array(IdSchema) }),
  box.extend({ parents: z.array(IdSchema) }), ellipsoid.extend({ parents: z.array(IdSchema) }),
  fieldSurface.extend({ parents: z.array(IdSchema) }),
]);
export type LayerPrimitive = z.infer<typeof PrimitiveSchema>;
