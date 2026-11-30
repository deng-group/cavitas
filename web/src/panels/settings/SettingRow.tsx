import { InfoButton } from "../../ui/controls";
import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { Pin, RotateCcw } from "lucide-react";
import { NOT_WIDGETS } from "../../settings/widget-names";
import { activeSet, placeWidget, removeWidget, WIDGETS_PER_SET } from "../../settings/widget-sets";
import type { ReactNode } from "react";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import { SettingsSchema, type Settings } from "../../settings/schema";
import { useScene } from "../../state/store";
import { SettingControl } from "./SettingControl";
import { splitUnit } from "../../ui/units";

const defaults = SettingsSchema.parse({});
export function SettingRow({ settingKey, settingPart, relatedKeys = [], children, label, hint, info, app }: {
  settingKey: keyof Settings; settingPart?: string; relatedKeys?: (keyof Settings)[]; children?: ReactNode; label?: string; hint?: string; info?: ReactNode; app?: boolean;
}) {
  const runtime = useRuntime();
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const base: SettingDefinition = SETTINGS_REGISTRY[settingKey];
  const definition = { ...base, ...(settingPart ? base.members?.[settingPart] : {}) };
  const keys = [settingKey, ...relatedKeys];
  const changed = keys.some((key) => JSON.stringify(settings[key]) !== JSON.stringify(defaults[key]));
  return (
    <div className="setting-row" data-setting={settingKey} data-changed={changed}>
      <div className="setting-label">
        {app && <span className="setting-app">{definition.app}</span>}
        <span className="inline-flex items-center gap-1">
          <span>{splitUnit(label ?? definition.label).name}</span>
          {changed && <span className="sr-only">Changed from default</span>}
          {info && <InfoButton text={info} of={label ?? definition.label} />}
          {!NOT_WIDGETS.has(settingKey) && <PinButton settingKey={settingKey} name={definition.ariaLabel} />}
        </span>
      </div>
      <div className="setting-control">{children ?? <SettingControl settingKey={settingKey} />}</div>
      <button type="button" className="icon-btn setting-reset" disabled={!changed}
        aria-label={`Reset ${definition.ariaLabel} to default`}
        onClick={() => {
          if (!relatedKeys.length) writeSetting(runtime, settingKey, structuredClone(defaults[settingKey]));
          else patch(Object.fromEntries(keys.map((key) => [key, structuredClone(defaults[key])])));
        }}>
        <RotateCcw size={12} strokeWidth={1.75} aria-hidden />
      </button>
      <p className="setting-help">{hint ?? definition.help}</p>
    </div>
  );
}

/**
 * Keeps the setting on the scene as a widget, or takes it off (`spec/panel/widgets.md`). Shown while the row is
 * hovered or holds focus, and always while the setting is pinned, so the row says where it also stands.
 */
function PinButton({ settingKey, name }: { settingKey: keyof Settings; name: string }) {
  const widgets = useScene((state) => state.settings.widgets);
  const patch = useScene((state) => state.patch);
  const set = activeSet(widgets);
  const pinned = set.widgets.some((widget) => widget.key === settingKey);
  const full = !pinned && set.widgets.length >= WIDGETS_PER_SET;
  return (
    <button type="button" className="icon-btn setting-pin" data-pinned={pinned || undefined} disabled={full} aria-pressed={pinned}
      aria-label={full ? `Show ${name} on the scene: ${set.name} is full` : pinned ? `Take ${name} off the scene` : `Show ${name} on the scene`}
      onClick={() => patch({ widgets: pinned ? removeWidget(widgets, settingKey) : placeWidget(widgets, settingKey) })}>
      <Pin size={12} strokeWidth={1.75} aria-hidden />
    </button>
  );
}
