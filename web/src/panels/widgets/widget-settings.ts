import { useMemo } from "react";
import { useContributed, writeContributed, type ContributedSetting } from "../../feature/settings";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import type { Settings } from "../../settings/schema";
import { NOT_WIDGETS, WIDGET_NAME_LENGTH, WIDGET_NAMES } from "../../settings/widget-names";
import type { Widget } from "../../settings/widget-sets";
import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { useScene } from "../../state/store";
import { contributedForm, widgetForm, type WidgetForm } from "./widget-form";

/** One setting as a widget draws it: the viewer's own, or one a feature or a layer declared. */
export interface WidgetSetting {
  key: string;
  /** Its name on a capsule. */
  name: string;
  definition: SettingDefinition;
  form: WidgetForm;
  value: unknown;
  contributed?: ContributedSetting;
}

/** Every setting that can stand on this scene, found by its key, and the way to write one. */
export function useWidgetSettings() {
  const runtime = useRuntime();
  const settings = useScene((state) => state.settings);
  const contributed = useContributed((state) => state.settings);
  return useMemo(() => {
    const find = (key: string): WidgetSetting | null => {
      const declared = contributed.get(key);
      if (declared) {
        const { definition, value } = declared;
        return { key, name: definition.label.slice(0, WIDGET_NAME_LENGTH).trimEnd(), definition, form: contributedForm(declared.property), value, contributed: declared };
      }
      if (!(key in SETTINGS_REGISTRY) || NOT_WIDGETS.has(key as keyof Settings)) return null;
      const own = key as keyof Settings;
      return { key, name: WIDGET_NAMES[own], definition: SETTINGS_REGISTRY[own], form: widgetForm(own), value: settings[own] };
    };
    return {
      find,
      /** The widgets of `listed` this build can draw, in order; one of a feature that is not here is kept in its set, not drawn. */
      drawn: (listed: readonly Widget[]) => listed.filter(({ key }, at) => find(key) !== null && listed.findIndex((each) => each.key === key) === at),
      write: (key: string, value: unknown) => {
        if (contributed.has(key)) writeContributed(runtime, key, value);
        else writeSetting(runtime, key as keyof Settings, value);
      },
      contributed,
    };
  }, [runtime, settings, contributed]);
}
