import { z } from "zod";
import { pythonName } from "./registry";
import { SETTING_KEYS, SettingsSchema } from "./schema";

/**
 * The declaration as JSON Schema: what the build writes beside the bundle as
 * `settings.schema.json`, and what Python (`cavitas.settings`) and Rust
 * (`cavitas-settings`) read, so neither keeps its own list.
 *
 * Each property carries, beside its type and default, the key's `scope` and
 * `place` (from the declaration's metadata) and its one Python keyword.
 */
export function settingsJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(SettingsSchema, { io: "input" }) as {
    properties: Record<string, Record<string, unknown>>;
  } & Record<string, unknown>;
  for (const key of SETTING_KEYS) schema.properties[key].python = pythonName(key);
  return schema;
}
