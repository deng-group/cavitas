import { z } from "zod";
import { SettingsSchema, type Settings } from "../../settings/schema";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import { NOT_WIDGETS } from "../../settings/widget-names";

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

/** The keys a `widgets` value names that this build can draw, in order: unknown keys are kept in the setting, not drawn. */
export function drawnWidgets(keys: readonly string[]): (keyof Settings)[] {
  const drawn: (keyof Settings)[] = [];
  for (const key of keys) {
    if (key in SETTINGS_REGISTRY && !NOT_WIDGETS.has(key as keyof Settings) && !drawn.includes(key as keyof Settings)) drawn.push(key as keyof Settings);
  }
  return drawn;
}

/** The value a capsule shows beside its name; a switch shows none, its fill is its state. */
export function widgetValue(key: keyof Settings, value: unknown): string {
  const definition: SettingDefinition = SETTINGS_REGISTRY[key];
  if (typeof value === "boolean") return "";
  if (typeof value === "string") return definition.kind === "colour" ? "" : value;
  if (typeof value === "number") {
    const decimals = definition.decimals ?? (Number.isInteger(value) ? 0 : 2);
    return value.toFixed(decimals);
  }
  return "";
}
