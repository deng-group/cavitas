import { z } from "zod";
const AxisRepeatSchema = z.strictObject({
  count: z.number().int().min(1).default(1),
  mode: z.enum(["both", "positive", "negative"]).default("both"),
});



/**
 * The three axes together, which is one setting rather than three.
 *
 * The default is parsed rather than written out, because a literal default is
 * taken as it stands: `{ a: {}, b: {}, c: {} }` would be stored with three
 * empty axes rather than three default ones, and every axis default would then
 * exist twice.
 */
export const RepeatSchema = z
  .strictObject({ a: AxisRepeatSchema, b: AxisRepeatSchema, c: AxisRepeatSchema })
  .default(() => ({
    a: AxisRepeatSchema.parse({}),
    b: AxisRepeatSchema.parse({}),
    c: AxisRepeatSchema.parse({}),
  }));

/**
 * The axis display: which directions it draws, and where and how large.
 *
 * One setting rather than eight, like `repeat`, and Python's short forms
 * (`axes="top-right"`, `axes={"at": "box bottom-left", "size": "25%"}`) are
 * expanded into it in `cavitas/studio/figure.py`.
 *
 * - `labels`: `abc` draws the lattice vectors, `xyz` the cartesian axes, and a
 *   list of three names any three fractional directions.
 * - `anchor`: against a corner of the `picture`, beside a corner of the lattice
 *   `box` (outside its left or right edge, level with its top or bottom), or
 *   centred on a fractional `point` of the cell.
 * - `size`: the display's square in CSS pixels, or with `unit: "box"` as a
 *   share of the box's diagonal on screen. `margin` is the gap from that square
 *   to the picture's edge or to the box.
 */
export const AXES_CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;

export const AxisDisplaySchema = z.strictObject({
  show: z.boolean().default(true),
  labels: z
    .union([
      z.enum(["abc", "xyz"]),
      z.array(z.strictObject({ label: z.string(), vector: z.tuple([z.number(), z.number(), z.number()]) })).length(3),
    ])
    .default("abc"),
  anchor: z.enum(["picture", "box", "point"]).default("picture"),
  corner: z.enum(AXES_CORNERS).default("bottom-left"),
  point: z.tuple([z.number(), z.number(), z.number()]).default([0, 0, 0]),
  size: z.number().positive().default(112),
  unit: z.enum(["px", "box"]).default("px"),
  margin: z.number().min(0).default(12),
  /** A halo drawn around the arrows and letters, or `none` (the default) for none. */
  ink: z.string().default("none"),
});

export const AxesSchema = AxisDisplaySchema.default(() => AxisDisplaySchema.parse({}));