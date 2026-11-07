import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { RotateCcw } from "lucide-react";
import type { ReactNode } from "react";
import type { Settings } from "../../settings/schema";
import { SettingsSchema } from "../../settings/schema";
import { SETTINGS_REGISTRY } from "../../settings/registry";
import { useScene } from "../../state/store";
const defaults = SettingsSchema.parse({});

/**
 * A setting carried by a collapsible keeps its switch, changed mark and reset on the header.
 *
 * The mark is drawn by the fold beside its title, the place a row draws it beside
 * its label; here it is only named for assistive technology. Spaced as a row's
 * control and reset are, so the header's switch stands in the rows' column.
 */
export function SettingHeader({ settingKey, also = [], children }: {
  settingKey: keyof Settings;
  /** Further settings the header carries, under the same changed mark and reset. */
  also?: (keyof Settings)[];
  children: ReactNode;
}) {
  const runtime = useRuntime();
  const keys = [settingKey, ...also];
  const values = useScene((state) => JSON.stringify(keys.map((key) => state.settings[key])));
  const changed = values !== JSON.stringify(keys.map((key) => defaults[key]));
  return <span className="setting-header" data-setting={settingKey} data-changed={changed}>
    {changed && <span className="sr-only">Changed from default</span>}
    {children}
    <button type="button" className="icon-btn setting-reset" disabled={!changed}
      aria-label={`Reset ${SETTINGS_REGISTRY[settingKey].ariaLabel} to default`}
      onClick={() => { for (const key of keys) writeSetting(runtime, key, structuredClone(defaults[key])); }}>
      <RotateCcw size={12} aria-hidden />
    </button>
  </span>;
}
