import { z } from "zod";
import { structureFields } from "./schema-structure";
import { cavitiesFields } from "./schema-cavities";
import { sceneFields } from "./schema-scene";
export { AXES_CORNERS, AxesSchema, RepeatSchema } from "./schema-layout";
export type { SettingPlace, SettingScope } from "./scope";
import type { SettingPlace, SettingScope } from "./scope";

/** Types and defaults are composed once from their subject schemas. */
export const SettingsSchema = z.strictObject({ ...structureFields, ...cavitiesFields, ...sceneFields });

/** What the panel holds. Inferred, so there is no second description to drift. */
export type Settings = z.infer<typeof SettingsSchema>;

/** Every settings key, in the order the schema names them. */
export const SETTING_KEYS = Object.keys(SettingsSchema.shape) as (keyof Settings)[];

/** What scope each key declared, read back off the schema rather than restated. */
export const SETTING_SCOPES = Object.fromEntries(
  Object.entries(SettingsSchema.shape).map(([key, field]) => [key, field.meta()?.scope]),
) as Record<keyof Settings, SettingScope>;

/** Where each key lives once machines are linked, read back off the schema like the scope. */
export const SETTING_PLACES = Object.fromEntries(
  Object.entries(SettingsSchema.shape).map(([key, field]) => [key, field.meta()?.place]),
) as Record<keyof Settings, SettingPlace>;

/**
 * Whether a change to this key crosses the link to another machine: a scene or
 * Workspace key does, a machine key never does. A key this build does not know
 * is not answered here; the ledger keeps and passes it on as it arrived
 * (`provenance.ts`).
 */
export function travels(key: string): boolean {
  const place = SETTING_PLACES[key as keyof Settings];
  return place === "scene" || place === "workspace";
}

/** Every key that crosses the link, in schema order. */
export const TRAVELLING_KEYS: readonly (keyof Settings)[] = SETTING_KEYS.filter(travels);

/** Whether this key is remembered on the device at all, which figure keys are not. */
export function isRemembered(key: string): boolean {
  const scope = SETTING_SCOPES[key as keyof Settings];
  return scope === "opening" || scope === "live";
}

/**
 * What a viewer keeps to itself even while every setting is shared: how its
 * own panel and chrome stand, and a search it would start on opening.
 */
export const STAYS_WITH_ITS_WINDOW: ReadonlySet<string> = new Set([
  "panelOpen",
  "panelWidth",
  "showPanelToggle",
  "showChrome",
  "chromeOnHover",
  "frameBesidePanel",
  "findCavitiesOnOpen",
  "widgets",
]);

/** Whether this key travels while `syncSettings` is `all`. */
export function travelsWithAll(key: string): boolean {
  return key in SETTING_SCOPES && !STAYS_WITH_ITS_WINDOW.has(key);
}

/** Whether a change to this key travels to viewers that are already open. */
export function isLive(key: string): boolean {
  return SETTING_SCOPES[key as keyof Settings] === "live";
}