import { InfoButton } from "../../ui/controls";
import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { RotateCcw } from "lucide-react";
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
