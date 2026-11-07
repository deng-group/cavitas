/**
 * The settings component (`spec/settings/component.md`): the one declaration of
 * every setting, where each lives, validation at every door, who changed what,
 * newest-wins merging and what a device remembers.
 *
 * It imports nothing from studio (`viewer/`, `panels/`, `shell/`, `state/`),
 * cavity or agent; they import it. `scripts/settings-boundary.test.ts` holds that.
 */
export * from "./clock";
export * from "./schema";
export { SETTING_PLACE_NAMES, type SettingPlace, type SettingScope } from "./scope";
export { SETTINGS_REGISTRY, matchingSettings, pythonName, settingByName, settingEntries, type SettingDefinition } from "./registry";
export { check, checkValue, isSetting, refusalText, type Checked, type Door, type Refusal } from "./validate";
export {
  byline,
  SettingsLedger,
  type Author,
  type MergeReport,
  type SetResult,
  type SettingRecord,
  type Why,
} from "./provenance";
export { forcedChange, plainObject, sanitizedForced, sanitizedSettings, touched } from "./remember";
export { settingsJsonSchema } from "./json";
