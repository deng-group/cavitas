import { z } from "zod";

/**
 * The scene's widgets, kept as named sets, one of them in use (`spec/panel/widgets.md`).
 *
 * A widget is a setting's key and, once it has been placed by hand, its cell on the scene's grid, counted from the
 * corner of the scene it was dropped nearest: a scene that grows or shrinks keeps each widget the same number of
 * cells from its corner, so a widget dropped at the foot stays at the foot. A widget with no cell yet (one Python or
 * an agent named) is laid out by `placeWidgets`.
 */
export const WIDGET_CORNERS = ["top-left", "top-right", "bottom-left", "bottom-right"] as const;
export type WidgetCorner = (typeof WIDGET_CORNERS)[number];

/** The most widgets one set holds. */
export const WIDGETS_PER_SET = 12;
/** The most sets kept. */
export const WIDGET_SETS = 24;

export const WidgetSchema = z.strictObject({
  key: z.string(),
  at: z.strictObject({ corner: z.enum(WIDGET_CORNERS), column: z.number().int().min(0), row: z.number().int().min(0) }).optional(),
});
export type Widget = z.infer<typeof WidgetSchema>;

export const WidgetSetSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1).max(40),
  widgets: z.array(WidgetSchema).max(WIDGETS_PER_SET),
});
export type WidgetSet = z.infer<typeof WidgetSetSchema>;

export const WidgetsSchema = z
  .strictObject({ active: z.string(), sets: z.array(WidgetSetSchema).min(1).max(WIDGET_SETS) })
  .default(() => ({ active: "widgets", sets: [{ id: "widgets", name: "Widgets", widgets: [] }] }));
export type Widgets = z.infer<typeof WidgetsSchema>;

/** The set in use; the first when the active id names none. */
export function activeSet(widgets: Widgets): WidgetSet {
  return widgets.sets.find((set) => set.id === widgets.active) ?? widgets.sets[0];
}

/** `widgets` with the set in use replaced by `change(set)`. */
export function withActive(widgets: Widgets, change: (set: WidgetSet) => WidgetSet): Widgets {
  const current = activeSet(widgets);
  return { ...widgets, sets: widgets.sets.map((set) => (set.id === current.id ? change(set) : set)) };
}

/** Put a setting on the set in use, at `at` or left for `placeWidgets`; a setting already there is moved, not doubled. */
export function placeWidget(widgets: Widgets, key: string, at?: Widget["at"]): Widgets {
  return withActive(widgets, (set) => {
    const others = set.widgets.filter((widget) => widget.key !== key);
    if (others.length >= WIDGETS_PER_SET) return set;
    const placed: Widget = at ? { key, at } : { key };
    const index = set.widgets.findIndex((widget) => widget.key === key);
    const order = [...others];
    order.splice(index < 0 ? others.length : index, 0, placed);
    return { ...set, widgets: order };
  });
}

export function removeWidget(widgets: Widgets, key: string): Widgets {
  return withActive(widgets, (set) => ({ ...set, widgets: set.widgets.filter((widget) => widget.key !== key) }));
}

/** A fresh id no set holds. */
function freshId(widgets: Widgets, base: string): string {
  const stem = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "set";
  let id = stem;
  for (let n = 2; widgets.sets.some((set) => set.id === id); n += 1) id = `${stem}-${n}`;
  return id;
}

/** A name no set holds, from `base`: "Fog and cavities", then "Fog and cavities 2". */
export function freshName(widgets: Widgets, base: string): string {
  let name = base;
  for (let n = 2; widgets.sets.some((set) => set.name === name); n += 1) name = `${base} ${n}`;
  return name;
}

/** A new empty set, put in use. */
export function newSet(widgets: Widgets, name = freshName(widgets, "New set")): Widgets {
  if (widgets.sets.length >= WIDGET_SETS) return widgets;
  const id = freshId(widgets, name);
  return { active: id, sets: [...widgets.sets, { id, name, widgets: [] }] };
}

/** A copy of a set beside it, put in use. */
export function duplicateSet(widgets: Widgets, id: string): Widgets {
  const source = widgets.sets.find((set) => set.id === id);
  if (!source || widgets.sets.length >= WIDGET_SETS) return widgets;
  const name = freshName(widgets, `${source.name} copy`);
  const copy = { ...structuredClone(source), id: freshId(widgets, name), name };
  const index = widgets.sets.indexOf(source);
  return { active: copy.id, sets: [...widgets.sets.slice(0, index + 1), copy, ...widgets.sets.slice(index + 1)] };
}

export function renameSet(widgets: Widgets, id: string, name: string): Widgets {
  const trimmed = name.trim().slice(0, 40);
  if (!trimmed) return widgets;
  return { ...widgets, sets: widgets.sets.map((set) => (set.id === id ? { ...set, name: trimmed } : set)) };
}

/** Delete a set; the last one is emptied instead, since there is always a set in use. */
export function deleteSet(widgets: Widgets, id: string): Widgets {
  if (widgets.sets.length === 1) return { ...widgets, sets: [{ ...widgets.sets[0], widgets: [] }] };
  const index = widgets.sets.findIndex((set) => set.id === id);
  if (index < 0) return widgets;
  const sets = widgets.sets.filter((set) => set.id !== id);
  return { active: widgets.active === id ? sets[Math.min(index, sets.length - 1)].id : widgets.active, sets };
}

export function chooseSet(widgets: Widgets, id: string): Widgets {
  return widgets.sets.some((set) => set.id === id) ? { ...widgets, active: id } : widgets;
}

/** One set as the file Export writes: the cavitas widget-set format, version 1. */
export function exportedSet(set: WidgetSet): string {
  return JSON.stringify({ cavitas: "widget-set", version: 1, name: set.name, widgets: set.widgets }, null, 2);
}

/** A set read back from an exported file, added and put in use; refused by name when the file is not one. */
export function importedSet(widgets: Widgets, text: string): { widgets: Widgets } | { refused: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { refused: "The file is not JSON; a widget set is the file Export writes." };
  }
  const file = z.strictObject({ cavitas: z.literal("widget-set"), version: z.literal(1), name: z.string().min(1), widgets: z.array(WidgetSchema).max(WIDGETS_PER_SET) }).safeParse(parsed);
  if (!file.success) return { refused: "The file is not a cavitas widget set (version 1); it is the file Export writes." };
  if (widgets.sets.length >= WIDGET_SETS) return { refused: `There are ${WIDGET_SETS} sets already; delete one first.` };
  const name = freshName(widgets, file.data.name.slice(0, 40));
  const id = freshId(widgets, name);
  return { widgets: { active: id, sets: [...widgets.sets, { id, name, widgets: file.data.widgets }] } };
}

/**
 * A remembered library and the widgets a view arrived with, together: the view's sets replace the same ids in the
 * library and join it otherwise, and the view's set is the one in use.
 */
export function mergedWidgets(library: Widgets | undefined, given: Widgets | undefined): Widgets | undefined {
  if (!given) return library;
  if (!library) return given;
  const ids = new Set(given.sets.map((set) => set.id));
  const sets = [...library.sets.filter((set) => !ids.has(set.id)), ...given.sets].slice(-WIDGET_SETS);
  return { active: given.active, sets };
}
