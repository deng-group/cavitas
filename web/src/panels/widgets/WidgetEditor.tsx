import { Minus } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useScene } from "../../state/store";
import type { Settings } from "../../settings/schema";
import { WIDGET_NAMES } from "../../settings/widget-names";
import { activeSet, withActive, type Widget, type Widgets } from "../../settings/widget-sets";
import { capsuleWidth, WidgetCapsule } from "./WidgetCapsule";
import { useWidgetEditing } from "./editing";
import { useSceneGrid } from "./useSceneGrid";
import { cellBox, PITCH, placeWidgets, QUARTERS, spanOf, toCorner, UNIT, type Cell, type Layout } from "./widget-grid";
import { drawnWidgets } from "./widget-form";
import { WidgetGallery } from "./WidgetGallery";

interface Drag {
  key: keyof Settings;
  from: "gallery" | "grid";
  width: number;
  /** Where in the capsule the pointer took it, in CSS pixels. */
  grabX: number;
  grabY: number;
  x: number;
  y: number;
  /** The cell it would land on, and whether it may. */
  cell: Cell | null;
  valid: boolean;
  /** Over the gallery, which is where a widget is put back. */
  away: boolean;
  /** The layout a drop here would make, the others moved aside. */
  proposed: Layout | null;
}

/**
 * Editing the scene's widgets (`spec/panel/widgets.md`): the scene steps back under a veil and shows its grid, every
 * free cell drawn; each widget of the set in use can be dragged to another cell, taken off by its badge, by dragging it
 * back onto the gallery, or by Delete, and moved a cell at a time with the arrow keys. The gallery floats over the
 * scene with the sets and a search of every setting, and Done keeps the edit where Cancel or Escape puts it back; one is dragged from it onto a free cell, or added with its button
 * to the first free cell along the foot. The dragged widget follows the pointer and the cell it would land on is drawn.
 */
export function WidgetEditor() {
  const settings = useScene((state) => state.settings);
  const patch = useScene((state) => state.patch);
  const { done, cancel } = useWidgetEditing();
  const layer = useRef<HTMLDivElement>(null);
  const gallery = useRef<HTMLDivElement>(null);
  const scene = useSceneGrid(layer, true, "editing");
  const [drag, setDrag] = useState<Drag | null>(null);
  const set = activeSet(settings.widgets);
  const widgets = useMemo(() => {
    const drawn = drawnWidgets(set.widgets.map((widget) => widget.key));
    return set.widgets.filter((widget) => drawn.includes(widget.key as keyof Settings));
  }, [set]);
  const family = layer.current ? getComputedStyle(layer.current).fontFamily : "sans-serif";
  const widthOf = (key: string) => capsuleWidth(key as keyof Settings, settings[key as keyof Settings], family);
  const layout = scene ? placeWidgets(scene.grid, scene.blocked, widgets, widgets.map((widget) => widthOf(widget.key)), scene.height) : null;

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !drag) cancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [drag, cancel]);

  /**
   * The layout with `key` put at `cell` and every other widget kept at the cell it stands on now, or moved aside to
   * the nearest free cells where `key` now stands; null when `cell` is off the grid or on the scene's own controls.
   */
  const arranged = (key: string, cell: Cell): Layout | null => {
    if (!scene || !layout) return null;
    if (cell.column < 0 || cell.row < 0 || cell.column + cell.span > scene.grid.columns || cell.row >= scene.grid.rows) return null;
    for (let column = cell.column; column < cell.column + cell.span; column += 1) if (scene.blocked.has(`${column},${cell.row}`)) return null;
    const order: Widget[] = [{ key, at: toCorner(scene.grid, cell) }];
    const widths = [widthOf(key)];
    for (const widget of widgets) {
      if (widget.key === key) continue;
      const standing = layout.placed.find((entry) => entry.key === widget.key);
      order.push(standing ? { key: widget.key, at: toCorner(scene.grid, standing.cell) } : { key: widget.key });
      widths.push(widthOf(widget.key));
    }
    const proposed = placeWidgets(scene.grid, scene.blocked, order, widths, scene.height);
    const landed = proposed.placed.find((entry) => entry.key === key)?.cell;
    return landed && landed.column === cell.column && landed.row === cell.row ? proposed : null;
  };

  /** The set as `proposed` lays it out (every drawn widget at its cell, the folded ones left to be laid), or with `key` taken off. */
  const written = (proposed: Layout | null, without?: string): Widgets => {
    if (!scene || !layout) return settings.widgets;
    const source = proposed ?? layout;
    return withActive(settings.widgets, (current) => {
      const kept: Widget[] = [];
      for (const widget of current.widgets) {
        if (widget.key === without) continue;
        const standing = source.placed.find((entry) => entry.key === widget.key);
        kept.push(standing ? { key: widget.key, at: toCorner(scene.grid, standing.cell) } : { key: widget.key });
      }
      if (proposed) for (const entry of proposed.placed) if (!kept.some((widget) => widget.key === entry.key)) kept.push({ key: entry.key, at: toCorner(scene.grid, entry.cell) });
      return { ...current, widgets: kept };
    });
  };

  const landing = (current: Drag, x: number, y: number): Pick<Drag, "cell" | "valid" | "away" | "proposed"> => {
    const ground = layer.current?.parentElement?.getBoundingClientRect();
    const shelf = gallery.current?.getBoundingClientRect();
    const away = Boolean(shelf && x >= shelf.left && x <= shelf.right && y >= shelf.top && y <= shelf.bottom);
    if (!scene || !ground || away) return { cell: null, valid: false, away, proposed: null };
    const cell = {
      column: Math.round((x - current.grabX - ground.left - scene.grid.inset) / UNIT),
      row: Math.round((y - current.grabY - ground.top - scene.grid.inset) / PITCH),
      span: spanOf(current.width),
    };
    const proposed = arranged(current.key, cell);
    return { cell, valid: proposed !== null, away, proposed };
  };

  const held = useRef(drag);
  held.current = drag;
  useEffect(() => {
    if (!drag) return;
    const move = (event: PointerEvent) => setDrag((current) => current && { ...current, x: event.clientX, y: event.clientY, ...landing(current, event.clientX, event.clientY) });
    const up = () => {
      const current = held.current;
      if (current?.valid && current.proposed) patch({ widgets: written(current.proposed) });
      else if (current?.from === "grid" && current.away) patch({ widgets: written(null, current.key) });
      setDrag(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  });

  const begin = (key: keyof Settings, from: Drag["from"], event: ReactPointerEvent<HTMLElement>, width: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const box = event.currentTarget.getBoundingClientRect();
    const fresh: Drag = { key, from, width, grabX: event.clientX - box.left, grabY: event.clientY - box.top, x: event.clientX, y: event.clientY, cell: null, valid: false, away: false, proposed: null };
    setDrag({ ...fresh, ...landing(fresh, event.clientX, event.clientY) });
  };

  /** Put a setting on the first free cell along the foot: the place a widget with no cell is given. */
  const add = (key: keyof Settings) => patch({ widgets: withActive(written(null, key), (current) => ({ ...current, widgets: [...current.widgets, { key }] })) });

  const nudge = (key: string, cell: Cell, columns: number, rows: number) => {
    const proposed = arranged(key, { ...cell, column: cell.column + columns, row: cell.row + rows });
    if (proposed) patch({ widgets: written(proposed) });
  };

  // While a drag would land, the others stand where it would put them, sliding aside as it passes.
  const shown = drag?.proposed ?? layout;
  const taken = new Set(scene?.blocked);
  for (const entry of shown?.placed ?? []) {
    if (entry.key === drag?.key) continue;
    for (let column = entry.cell.column; column < entry.cell.column + entry.cell.span; column += 1) taken.add(`${column},${entry.cell.row}`);
  }

  const free: Cell[] = [];
  if (scene) {
    for (let row = 0; row < scene.grid.rows; row += 1) {
      for (let column = 0; column + QUARTERS <= scene.grid.columns; column += QUARTERS) {
        let open = true;
        for (let quarter = column; quarter < column + QUARTERS; quarter += 1) if (taken.has(`${quarter},${row}`)) open = false;
        if (open) free.push({ column, row, span: QUARTERS });
      }
    }
  }

  return (
    <div ref={layer} className="widget-editor" data-dragging={drag ? "" : undefined}>
      <div className="widget-veil" aria-hidden />
      {scene && free.map((cell) => {
        const box = cellBox(scene.grid, cell);
        return <span key={`${cell.column},${cell.row}`} className="widget-cell" style={{ left: box.left, top: box.top }} aria-hidden />;
      })}
      {scene && drag?.cell && !drag.away && (
        <span className="widget-target" data-valid={drag.valid || undefined}
          style={{ left: cellBox(scene.grid, drag.cell).left, top: cellBox(scene.grid, drag.cell).top, width: cellBox(scene.grid, drag.cell).right - cellBox(scene.grid, drag.cell).left }} aria-hidden />
      )}
      <div role="list" aria-label={`Widgets of ${set.name}`}>
        {scene && shown?.placed.map(({ key, cell }) => {
          const box = cellBox(scene.grid, cell);
          const settingKey = key as keyof Settings;
          const name = WIDGET_NAMES[settingKey];
          const width = box.right - box.left;
          return (
            <div key={key} role="listitem" className="widget-editing" data-lifted={drag?.key === key || undefined} style={{ left: box.left, top: box.top }}
              tabIndex={0} aria-label={`${name}: drag or use the arrow keys to move it, Delete to take it off`}
              onPointerDown={(event) => begin(settingKey, "grid", event, widthOf(key))}
              onKeyDown={(event) => {
                const across = event.shiftKey ? 1 : QUARTERS;
                const step = { ArrowLeft: [-across, 0], ArrowRight: [across, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
                if (step) { event.preventDefault(); nudge(key, cell, step[0], step[1]); }
                if (event.key === "Delete" || event.key === "Backspace") { event.preventDefault(); patch({ widgets: written(null, key) }); }
              }}>
              <WidgetCapsule settingKey={settingKey} value={settings[settingKey]} inert style={{ width }} />
              <button type="button" className="widget-remove" aria-label={`Take ${name} off the scene`}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => patch({ widgets: written(null, key) })}>
                <Minus size={10} strokeWidth={2.5} aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <WidgetGallery shelf={gallery} placed={new Set(layout?.placed.map((entry) => entry.key))} folded={layout?.folded ?? []}
        onGrab={(key, event) => begin(key, "gallery", event, widthOf(key))} onAdd={add} onDone={done} onCancel={cancel} />
      {drag && (
        <span className="widget-ghost" data-away={drag.away || undefined} style={{ left: drag.x - drag.grabX, top: drag.y - drag.grabY }} aria-hidden>
          <WidgetCapsule settingKey={drag.key} value={settings[drag.key]} inert />
        </span>
      )}
    </div>
  );
}
