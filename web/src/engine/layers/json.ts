/** Deterministic publication of the accepted contract, independently of the UI bundle. */
import { z } from "zod";
import { ENGINE_API } from "./migrate";
import { ContributionsSchema } from "./contributions";
import { LayerDescriptionSchema, LayerOperationSchema, LayerPatchSchema } from "./schema";

const schemas = {
  "layers.schema.json": LayerDescriptionSchema,
  "layers-patch.schema.json": LayerPatchSchema,
  "layers-operation.schema.json": LayerOperationSchema,
  "layers-contributions.schema.json": ContributionsSchema,
};
export function layerJsonSchemas(): Record<string, string> {
  return Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [name, `${JSON.stringify({
    ...z.toJSONSchema(schema, { target: "draft-2020-12", io: "input", reused: "ref" }),
    $id: `urn:cavitas:engine:${ENGINE_API}:${name}`,
    $comment: "The layer contract: spec/engine/layers.md.",
  }, null, 2)}\n`]));
}
