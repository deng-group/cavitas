import { describe, expect, it } from "vitest";
import { SETTING_KEYS } from "../src/settings/schema";
import { NOT_WIDGETS, WIDGET_NAME_LENGTH, WIDGET_NAMES } from "../src/settings/widget-names";
import {
  activeSet, deleteSet, duplicateSet, exportedSet, importedSet, mergedWidgets, newSet, placeWidget, removeWidget, renameSet,
  WidgetsSchema, WIDGETS_PER_SET,
} from "../src/settings/widget-sets";
import { widgetForm } from "../src/panels/widgets/widget-form";
import { blockedCells, cellBox, fromCorner, gridFor, PITCH, placeWidgets, QUARTERS, spanOf, toCorner } from "../src/panels/widgets/widget-grid";

describe("every setting can be a widget", () => {
  it("has a name of its own, short enough for a capsule", () => {
    const names = SETTING_KEYS.map((key) => WIDGET_NAMES[key]);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name.length, name).toBeLessThanOrEqual(WIDGET_NAME_LENGTH);
  });

  it("is a switch, a card or a link by its type", () => {
    expect(widgetForm("showCavities")).toBe("toggle");
    expect(widgetForm("cavityMode")).toBe("card");
    expect(widgetForm("fog")).toBe("card");
    expect(widgetForm("background")).toBe("card");
    expect(widgetForm("light")).toBe("link");
    expect(widgetForm("cavityColorRange")).toBe("link");
    expect(widgetForm("repeat")).toBe("link");
    for (const key of SETTING_KEYS) if (!NOT_WIDGETS.has(key)) expect(["toggle", "card", "link"]).toContain(widgetForm(key));
  });
});

describe("the scene's grid", () => {
  const grid = gridFor(1440, 900, 20);

  it("is the corner row's button and gap, with columns of a quarter cell", () => {
    expect(grid.rows).toBe(Math.floor((900 - 40 + 5) / PITCH));
    expect(spanOf(30)).toBe(QUARTERS);
    expect(cellBox(grid, { column: 0, row: 0, span: QUARTERS })).toEqual({ left: 20, top: 20, right: 56, bottom: 56 });
  });

  it("keeps a widget its count of cells from the corner it was dropped nearest", () => {
    const cell = { column: grid.columns - 12, row: grid.rows - 2, span: 8 };
    const at = toCorner(grid, cell);
    expect(at).toEqual({ corner: "bottom-right", column: 4, row: 1 });
    const wider = gridFor(1800, 1000, 20);
    expect(fromCorner(wider, at, 8)).toEqual({ column: wider.columns - 12, row: wider.rows - 2, span: 8 });
  });

  it("lays widgets with no cell along the foot from the trailing corner, in the set's order", () => {
    const layout = placeWidgets(grid, new Set(), [{ key: "a" }, { key: "b" }, { key: "c" }], [60, 60, 60], 900);
    const [a, b, c] = layout.placed.map((entry) => entry.cell);
    expect([a.row, b.row, c.row]).toEqual([grid.rows - 1, grid.rows - 1, grid.rows - 1]);
    expect(a.column).toBeLessThan(b.column);
    expect(c.column + c.span).toBe(grid.columns);
    expect(cellBox(grid, b).left - cellBox(grid, a).right).toBe(5);
  });

  it("keeps the set's order across rows when they wrap: earlier rows above, each read left to right", () => {
    const narrow = gridFor(400, 700, 20);
    const keys = ["a", "b", "c", "d", "e", "f"];
    const layout = placeWidgets(narrow, new Set(), keys.map((key) => ({ key })), [110, 140, 70, 90, 120, 70], 700);
    const cells = layout.placed.map((entry) => entry.cell);
    for (let index = 1; index < cells.length; index += 1) {
      const before = cells[index - 1], after = cells[index];
      expect(after.row > before.row || (after.row === before.row && after.column > before.column), `${keys[index - 1]} then ${keys[index]}`).toBe(true);
    }
  });

  it("lays them down the trailing edge on a short scene", () => {
    const short = gridFor(900, 300, 20);
    const layout = placeWidgets(short, new Set(), [{ key: "a" }, { key: "b" }], [60, 60], 300);
    expect(layout.placed.map((entry) => entry.cell.row)).toEqual([0, 1]);
  });

  it("keeps off the scene's own controls and folds what does not fit, last first", () => {
    const small = gridFor(330, 260, 20);
    const blocked = blockedCells(small, [{ left: 0, top: 0, right: 330, bottom: 150 }]);
    const widgets = [{ key: "a" }, { key: "b" }, { key: "c" }, { key: "d" }, { key: "e" }];
    const layout = placeWidgets(small, blocked, widgets, [120, 120, 120, 120, 120], 260);
    for (const { cell } of layout.placed) expect(cellBox(small, cell).top).toBeGreaterThanOrEqual(150);
    expect(layout.folded.at(-1)).toBe("e");
    expect(layout.more).not.toBeNull();
  });

  it("moves a widget dropped on a taken cell to the nearest free one", () => {
    const at = toCorner(grid, { column: 0, row: 0, span: 8 });
    const layout = placeWidgets(grid, new Set(["0,0"]), [{ key: "a", at }], [100], 900);
    expect(layout.placed[0].cell.row === 0 ? layout.placed[0].cell.column : 0).toBeGreaterThan(0);
  });
});

describe("widget sets", () => {
  const start = WidgetsSchema.parse(undefined);

  it("adds, moves and removes widgets of the set in use", () => {
    let widgets = placeWidget(start, "fog");
    widgets = placeWidget(widgets, "spin", { corner: "top-left", column: 0, row: 3 });
    widgets = placeWidget(widgets, "fog", { corner: "bottom-right", column: 0, row: 0 });
    expect(activeSet(widgets).widgets).toEqual([{ key: "fog", at: { corner: "bottom-right", column: 0, row: 0 } }, { key: "spin", at: { corner: "top-left", column: 0, row: 3 } }]);
    expect(activeSet(removeWidget(widgets, "fog")).widgets.map((widget) => widget.key)).toEqual(["spin"]);
    let full = start;
    for (let index = 0; index < WIDGETS_PER_SET + 2; index += 1) full = placeWidget(full, `key${index}`);
    expect(activeSet(full).widgets).toHaveLength(WIDGETS_PER_SET);
  });

  it("makes, renames, copies and deletes sets, always keeping one in use", () => {
    let widgets = renameSet(placeWidget(newSet(start), "fog"), "new-set", "Light");
    expect(activeSet(widgets).name).toBe("Light");
    widgets = duplicateSet(widgets, "new-set");
    expect(activeSet(widgets).name).toBe("Light copy");
    expect(activeSet(widgets).widgets).toEqual([{ key: "fog" }]);
    widgets = deleteSet(widgets, widgets.active);
    expect(widgets.sets).toHaveLength(2);
    widgets = deleteSet(deleteSet(widgets, widgets.sets[0].id), widgets.sets[1].id);
    expect(widgets.sets).toHaveLength(1);
  });

  it("exports a set and imports it back beside the others, refusing a file that is not one", () => {
    const widgets = placeWidget(start, "fog", { corner: "top-right", column: 2, row: 1 });
    const back = importedSet(widgets, exportedSet(activeSet(widgets)));
    expect("widgets" in back && activeSet(back.widgets)).toMatchObject({ name: "Widgets 2", widgets: activeSet(widgets).widgets });
    expect(importedSet(widgets, "{}")).toHaveProperty("refused");
    expect(importedSet(widgets, "not json")).toHaveProperty("refused");
  });

  it("joins the sets a view names to the library a device keeps", () => {
    const library = newSet(start, "Mine");
    const given = { active: "this-view", sets: [{ id: "this-view", name: "This view", widgets: [{ key: "fog" }] }] };
    const merged = mergedWidgets(library, given)!;
    expect(merged.sets.map((set) => set.name)).toEqual(["Widgets", "Mine", "This view"]);
    expect(merged.active).toBe("this-view");
  });
});
