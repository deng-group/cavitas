import { LayoutGrid } from "lucide-react";
import { useScene } from "../../state/store";
import type { Settings } from "../../settings/schema";
import { activeSet } from "../../settings/widget-sets";
import { SettingRow } from "../settings/SettingRow";
import { useWidgetEditing } from "../widgets/editing";
import { drawnWidgets } from "../widgets/widget-form";
import { WidgetSetMenu } from "../widgets/WidgetSetMenu";

/**
 * Settings › Widgets (`spec/panel/widgets.md`): the set in use with its menu, the way into editing the scene's grid,
 * and each widget of the set as the panel's own row, so a widget folded off a small scene is still one press away.
 */
export function WidgetsTab() {
  const widgets = useScene((state) => state.settings.widgets);
  const { start } = useWidgetEditing();
  const set = activeSet(widgets);
  const keys = drawnWidgets(set.widgets.map((widget) => widget.key)) as (keyof Settings)[];
  return (
    <div className="grid gap-3 pt-1" data-python="widgets">
      <div className="flex items-center justify-between gap-2">
        <WidgetSetMenu />
        <button type="button" className="widget-edit-button" onClick={start}>
          <LayoutGrid size={14} strokeWidth={1.75} aria-hidden />
          Edit widgets
        </button>
      </div>
      {keys.length ? (
        <div>{keys.map((key) => <SettingRow key={key} settingKey={key} app />)}</div>
      ) : (
        <p className="text-[12px] text-ink-muted">Nothing on the scene yet.</p>
      )}
    </div>
  );
}
