import { useEffect, useMemo, useRef, useState } from "react";
import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { useScene } from "../../state/store";
import { useSelection } from "../../state/selection";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import type { Settings } from "../../settings/schema";
import { activeSet } from "../../settings/widget-sets";
import { SettingRow } from "../settings/SettingRow";
import { capsuleWidth, WidgetCapsule } from "./WidgetCapsule";
import { useWidgetEditing } from "./editing";
import { useSceneGrid } from "./useSceneGrid";
import { cellBox, placeWidgets } from "./widget-grid";
import { drawnWidgets, widgetForm } from "./widget-form";
import { WidgetEditor } from "./WidgetEditor";

const CARD_WIDTH = 300;

/**
 * The widgets of the set in use, each on its cell of the scene's grid (`spec/panel/widgets.md`). A switch changes on
 * the press; a choice, a number or a colour opens the panel's own row on a card beside it; anything larger opens the
 * panel at that setting. What does not fit folds into a "+N" capsule that opens the editor, as a right-click on any
 * widget does. While editing, the editor stands in the dock's place.
 */
export function WidgetDock({ onFind }: { onFind(label: string): void }) {
  const runtime = useRuntime();
  const settings = useScene((state) => state.settings);
  const { editing, start } = useWidgetEditing();
  const set = activeSet(settings.widgets);
  const widgets = useMemo(() => {
    const drawn = drawnWidgets(set.widgets.map((widget) => widget.key));
    return set.widgets.filter((widget) => drawn.includes(widget.key as keyof Settings));
  }, [set]);
  const layer = useRef<HTMLDivElement>(null);
  const stripOpen = useSelection((state) => state.open);
  const scene = useSceneGrid(layer, !editing && widgets.length > 0 && settings.showChrome, `${settings.panelOpen} ${settings.panelWidth} ${stripOpen}`);
  const [card, setCard] = useState<{ key: keyof Settings; left: number; top: number; above: boolean } | null>(null);

  useEffect(() => {
    if (!card) return;
    const close = (event: PointerEvent) => {
      const target = event.composedPath()[0] as Node;
      if (layer.current?.contains(target) || document.querySelector(".widget-card")?.contains(target)) return;
      setCard(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") setCard(null);
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("keydown", key);
    };
  }, [card]);

  if (!settings.showChrome) return null;
  if (editing) return <WidgetEditor />;
  if (!widgets.length) return null;
  const family = layer.current ? getComputedStyle(layer.current).fontFamily : "sans-serif";
  const widths = widgets.map((widget) => capsuleWidth(widget.key as keyof Settings, settings[widget.key as keyof Settings], family));
  const layout = scene ? placeWidgets(scene.grid, scene.blocked, widgets, widths, scene.height) : null;

  const press = (key: keyof Settings, button: HTMLButtonElement) => {
    const form = widgetForm(key);
    const definition: SettingDefinition = SETTINGS_REGISTRY[key];
    if (form === "toggle") { writeSetting(runtime, key, !settings[key]); return; }
    if (form === "link") { onFind(definition.label); return; }
    if (card?.key === key) { setCard(null); return; }
    const at = button.getBoundingClientRect();
    const width = Math.min(CARD_WIDTH, window.innerWidth - 16);
    const right = at.left + at.width / 2 > window.innerWidth / 2;
    const above = at.top + at.height / 2 > window.innerHeight / 2;
    const left = right ? at.right - width : at.left;
    setCard({ key, left: Math.max(8, Math.min(left, window.innerWidth - width - 8)), top: above ? at.top - 8 : at.bottom + 8, above });
  };

  return (
    <div ref={layer} className="widget-layer" role="toolbar" aria-label="Widgets"
      data-shown={layout?.placed.map((entry) => entry.key).join(" ")} data-folded={layout?.folded.join(" ")}>
      {layout?.placed.map(({ key, cell }) => {
        const box = cellBox(scene!.grid, cell);
        const settingKey = key as keyof Settings;
        return (
          <WidgetCapsule key={key} settingKey={settingKey} value={settings[settingKey]} open={card?.key === key}
            style={{ left: box.left, top: box.top, width: box.right - box.left }} className="widget-placed"
            onPress={(button) => press(settingKey, button)}
            onContextMenu={(event) => { event.preventDefault(); start(); }} />
        );
      })}
      {layout?.more && (
        <button type="button" className="widget-capsule widget-more widget-placed glass"
          style={{ left: cellBox(scene!.grid, layout.more).left, top: cellBox(scene!.grid, layout.more).top, width: cellBox(scene!.grid, layout.more).right - cellBox(scene!.grid, layout.more).left }}
          aria-label={`${layout.folded.length} more widgets: edit the widgets`} onClick={start}>
          +{layout.folded.length}
        </button>
      )}
      {card && (
        <div role="dialog" aria-label={SETTINGS_REGISTRY[card.key].label} className="widget-card" data-above={card.above || undefined}
          style={{ left: card.left, top: card.top, width: Math.min(CARD_WIDTH, window.innerWidth - 16) }}>
          <SettingRow settingKey={card.key} />
        </div>
      )}
    </div>
  );
}
