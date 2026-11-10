/** Declarative activation payload, not an extension installer or UI framework. */
import { z } from "zod";
import { LayerDescriptionSchema } from "./schema";
import { IdSchema, JsonSchemaSchema } from "./values";

/** Bundle-relative paths only; no absolute paths, schemes, parent segments or query strings. */
const bundlePath = z.string().regex(/^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/);
export const ContributionsSchema = z.strictObject({
  commands: z.array(z.strictObject({
    id: IdSchema, label: z.string().min(1), description: z.string().optional(), parameters: JsonSchemaSchema.optional(),
  })),
  panels: z.array(z.strictObject({ id: IdSchema, label: z.string().min(1), entry: bundlePath })),
  layers: z.array(z.strictObject({ id: IdSchema, label: z.string().min(1), description: LayerDescriptionSchema })),
  settings: bundlePath.optional(),
});
