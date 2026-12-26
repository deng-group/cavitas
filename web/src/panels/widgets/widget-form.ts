import { z } from "zod";
import { SettingsSchema, type Settings } from "../../settings/schema";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import type { Property } from "../../feature/types";

interface Shape { type?: string; enum?: string[]; anyOf?: Shape[]; pattern?: string }
const shapes = z.toJSONSchema(SettingsSchema, { io: "input" }).properties as Record<keyof Settings, Shape>;

/**
 * What a setting's widget does when pressed, read off its type rather than declared per setting:
 * - `toggle`: a switch, so the press is the change itself (a Control Center control);
 * - `card`: one value among choices, a number or a colour, so the press opens the panel's own row beside it;
 * - `link`: anything larger (a pair, a range, the repeat, the box), so the press opens the panel at that setting.
 */
export type WidgetForm = "toggle" | "card" | "link";

export function widgetForm(key: keyof Settings): WidgetForm {
  const declared = shapes[key];
  if (declared.anyOf?.some((entry) => entry.type === "null")) return "link";
  const definition: SettingDefinition = SETTINGS_REGISTRY[key];
  if (declared.type === "boolean") return "toggle";
  if (declared.enum) return "card";
  if (declared.type === "number") return "card";
  if (declared.type === "string" && definition.kind === "colour") return "card";
  return "link";
}

/** The same for a setting a feature or a layer declared. */
export const contributedForm = (property: Property): WidgetForm =>
  property.type === "boolean" ? "toggle" : property.type === "string" && !property.enum && property.format !== "color" ? "link" : "card";

/** The value a capsule shows beside its name; a switch shows none, its fill is its state. */
export function widgetValue(definition: SettingDefinition, value: unknown): string {
  if (typeof value === "string") return definition.kind === "colour" ? "" : value;
  if (typeof value === "number") {
    const decimals = definition.decimals ?? (Number.isInteger(value) ? 0 : 2);
    return value.toFixed(decimals);
  }
  return "";
}
