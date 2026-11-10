import { describe, expect, it } from "vitest";
import {
  addTab, allTabs, breakSplit, EMPTY, focusedTab, focusTab, insertBeside, layoutOf, maximize, moveEntry, moveTab, orderedGroups, publicLayout,
  removeTab, selectTab, stepTab, type Model,
} from "../src/workspace/model";
import { EDGE, stripIndex, zoneAt, zoneLabel, zoneRect } from "../src/workspace/zones";
import { distributedAt, paneFrames, placeOnPlayhead, spreadAt, type PaneEntry } from "../src/shell/protocol";
import { layoutRects, MIN_SHARE, resizeSplit, type LayoutNode } from "../src/shell/layout";

const opened = (...panes: string[]): Model => panes.reduce((model, pane) => addTab(model, pane), EMPTY);

/** The strip as its tabs: a lone tab's name, or a split's rows and columns of names. */
const shape = (model: Model): unknown[] => model.entries.map((entry) => named(model, entry.layout));
function named(model: Model, node: LayoutNode): unknown {
  if ("pane" in node) return model.groups.find((group) => group.id === `g${node.pane}`)!.tabs[0];
  return { [node.split]: node.children.map((child) => named(model, child)) };
}

describe("the Workspace's model", () => {
  it("opens each tab as a lone tab of the strip, just after the one showing, and shows it", () => {
    let model = opened("p0", "p1");
    expect(model.groups).toEqual([{ id: "g1", tabs: ["p0"], active: "p0" }, { id: "g2", tabs: ["p1"], active: "p1" }]);
    expect(model.entries.map((entry) => entry.layout)).toEqual([{ pane: 1 }, { pane: 2 }]);
    expect(layoutOf(model)).toEqual({ pane: 2 });
    expect(model.focused).toBe("g2");
    expect(focusedTab(model)).toBe("p1");
    model = addTab(focusTab(model, "p0"), "p2");
    expect(allTabs(model)).toEqual(["p0", "p2", "p1"]);
  });

  it("splits right and down beside a group of the split showing, the groups of a split sharing it equally", () => {
    let model = opened("p0");
    model = addTab(model, "p1", { side: "right" });
    expect(model.entries).toHaveLength(1);
    expect(layoutOf(model)).toEqual({ split: "row", sizes: [0.5, 0.5], children: [{ pane: 1 }, { pane: 2 }] });
    model = addTab(model, "p2", { group: "g2", side: "down" });
    expect(layoutOf(model)).toEqual({
      split: "row", sizes: [0.5, 0.5],
      children: [{ pane: 1 }, { split: "column", sizes: [0.5, 0.5], children: [{ pane: 2 }, { pane: 3 }] }],
    });
    model = addTab(model, "p3", { group: "g1", side: "right" });
    // A row already runs that way, so the new group is a sibling and the row's three groups share it equally.
    const thirds = (layoutOf(model) as { sizes: number[] }).sizes;
    expect(thirds).toHaveLength(3);
    for (const share of thirds) expect(share).toBeCloseTo(1 / 3);
    expect(orderedGroups(model).map((group) => group.id)).toEqual(["g1", "g4", "g2", "g3"]);
    expect(model.focused).toBe("g4");
  });

  it("puts a new group before its target for left and up", () => {
    expect(insertBeside({ pane: 1 }, 1, 2, "left")).toEqual({ split: "row", sizes: [0.5, 0.5], children: [{ pane: 2 }, { pane: 1 }] });
    expect(insertBeside({ pane: 1 }, 1, 2, "up")).toEqual({ split: "column", sizes: [0.5, 0.5], children: [{ pane: 2 }, { pane: 1 }] });
  });

  it("drags one tab into a split, and every other tab stays a lone tab", () => {
    let model = opened("p0", "p1", "p2", "p3");
    model = focusTab(model, "p0");
    model = moveTab(model, "p2", { group: "g1", side: "right" });
    expect(shape(model)).toEqual([{ row: ["p0", "p2"] }, "p1", "p3"]);
    expect(allTabs(model)).toEqual(["p0", "p2", "p1", "p3"]);
    expect(focusedTab(model)).toBe("p2");
  });

  it("drags a tab out of a split to the strip, where it stands alone, and the split keeps the rest", () => {
    let model = addTab(addTab(opened("p0", "p1"), "p2", { side: "right" }), "p3", { side: "down" });
    // The split is p1 | p2 / p3, after the lone p0.
    model = moveTab(model, "p2", { index: 0 });
    expect(allTabs(model)).toEqual(["p2", "p0", "p1", "p3"]);
    expect(shape(model)).toEqual(["p2", "p0", { row: ["p1", "p3"] }]);
    expect(focusedTab(model)).toBe("p2");
    // The last tab out of a split leaves a lone tab, no split of one.
    model = moveTab(model, "p3", { index: 4 });
    expect(shape(model)).toEqual(["p2", "p0", "p1", "p3"]);
  });

  it("moves a split along the strip whole, as one tab", () => {
    let model = addTab(opened("p0", "p1"), "p2", { side: "right" });
    model = addTab(model, "p3");
    expect(shape(model)).toEqual(["p0", { row: ["p1", "p2"] }, "p3"]);
    model = moveEntry(model, model.entries[1].id, 0);
    expect(shape(model)).toEqual([{ row: ["p1", "p2"] }, "p0", "p3"]);
    model = moveEntry(model, model.entries[0].id, 3);
    expect(shape(model)).toEqual(["p0", "p3", { row: ["p1", "p2"] }]);
  });

  it("breaks a split into lone tabs where it stood, the focused one showing", () => {
    let model = addTab(addTab(opened("p0", "p1"), "p2", { side: "right" }), "p3", { side: "down" });
    model = addTab(focusTab(model, "p2"), "p4");
    model = focusTab(model, "p2");
    model = breakSplit(model, "p1");
    expect(shape(model)).toEqual(["p0", "p1", "p2", "p3", "p4"]);
    expect(focusedTab(model)).toBe("p2");
    expect(layoutOf(model)).toEqual({ pane: 3 });
    expect(breakSplit(model, "p0")).toBe(model);
  });

  it("moves a lone tab along the strip, the index counted as the strip stood", () => {
    let model = opened("p0", "p1", "p2");
    model = moveTab(model, "p0", { index: 3 });
    expect(allTabs(model)).toEqual(["p1", "p2", "p0"]);
    model = moveTab(model, "p0", { index: 0 });
    expect(allTabs(model)).toEqual(["p0", "p1", "p2"]);
  });

  it("does nothing when a lone tab is dragged against itself", () => {
    const model = opened("p0");
    expect(moveTab(model, "p0", { group: "g1", side: "right" })).toBe(model);
  });

  it("closes a lone tab and shows the tab to its right, else its left", () => {
    let model = opened("p0", "p1", "p2");
    model = focusTab(model, "p1");
    model = removeTab(model, "p1");
    expect(focusedTab(model)).toBe("p2");
    model = removeTab(model, "p2");
    expect(focusedTab(model)).toBe("p0");
    model = removeTab(model, "p0");
    expect(model.entries).toEqual([]);
    expect(layoutOf(model)).toBeNull();
    expect(model.focused).toBeNull();
  });

  it("closes a split's group, the groups left sharing the split equally, and the split keeps showing", () => {
    let model = addTab(addTab(opened("p0"), "p1", { side: "right" }), "p2", { group: "g2", side: "right" });
    model = removeTab(model, "p1");
    expect(model.groups.map((group) => group.id)).toEqual(["g1", "g3"]);
    const sizes = (layoutOf(model) as { sizes: number[] }).sizes;
    expect(sizes[0]).toBeCloseTo(1 / 2);
    expect(sizes[1]).toBeCloseTo(1 / 2);
    expect(model.focused).toBe("g3");
    expect(removeTab(model, "p2").focused).toBe("g1");
  });

  it("steps along the strip and selects by position, nine the last", () => {
    let model = addTab(opened("p0", "p1"), "p2", { side: "right" });
    model = addTab(model, "p3");
    model = stepTab(model, 1);
    expect(focusedTab(model)).toBe("p0");
    model = stepTab(model, -1);
    expect(focusedTab(model)).toBe("p3");
    expect(focusedTab(selectTab(model, 3))).toBe("p2");
    expect(selectTab(model, 3).showing).toBe(selectTab(model, 2).showing);
    expect(focusedTab(selectTab(model, 9))).toBe("p3");
    expect(selectTab(model, 7)).toBe(model);
  });

  it("maximizes a group of the split showing and gives the layout back when that group closes", () => {
    let model = addTab(opened("p0"), "p1", { side: "right" });
    model = maximize(model, "g2");
    expect(model.maximized).toBe("g2");
    model = removeTab(model, "p1");
    expect(model.maximized).toBeNull();
  });

  it("says its layout with group names", () => {
    const model = addTab(opened("p0"), "p1", { side: "down" });
    expect(publicLayout(layoutOf(model))).toEqual({ split: "column", sizes: [0.5, 0.5], children: [{ group: "g1" }, { group: "g2" }] });
  });

  it("drags dividers with the split page's MIN_SHARE", () => {
    const model = addTab(opened("p0"), "p1", { side: "right" });
    const dragged = resizeSplit(layoutOf(model)!, [], 0, 0.01);
    expect((dragged as { sizes: number[] }).sizes[0]).toBeCloseTo(MIN_SHARE);
    expect([...layoutRects(dragged, { x: 0, y: 0, width: 1000, height: 600 }, 1).panes.keys()]).toEqual([1, 2]);
  });
});

describe("drop zones", () => {
  const rect = { x: 100, y: 50, width: 400, height: 300 };

  it("splits on the outer 18% of an edge, and the middle is no split", () => {
    expect(EDGE).toBe(0.18);
    expect(zoneAt(rect, { x: 100 + 0.17 * 400, y: 200 })).toBe("left");
    expect(zoneAt(rect, { x: 100 + 0.19 * 400, y: 200 })).toBe("middle");
    expect(zoneAt(rect, { x: 500 - 0.1 * 400, y: 200 })).toBe("right");
    expect(zoneAt(rect, { x: 300, y: 50 + 0.05 * 300 })).toBe("up");
    expect(zoneAt(rect, { x: 300, y: 350 - 0.05 * 300 })).toBe("down");
    expect(zoneAt(rect, { x: 300, y: 200 })).toBe("middle");
  });

  it("gives a corner to the nearer edge, and nothing outside the group", () => {
    expect(zoneAt(rect, { x: 102, y: 60 })).toBe("left");
    expect(zoneAt(rect, { x: 120, y: 52 })).toBe("up");
    expect(zoneAt(rect, { x: 99, y: 200 })).toBeNull();
    expect(zoneAt({ ...rect, width: 0 }, { x: 100, y: 200 })).toBeNull();
  });

  it("previews the half a new group takes, or the whole group", () => {
    expect(zoneRect(rect, "right")).toEqual({ x: 300, y: 50, width: 200, height: 300 });
    expect(zoneRect(rect, "up")).toEqual({ x: 100, y: 50, width: 400, height: 150 });
    expect(zoneRect(rect, "middle")).toEqual(rect);
    expect(zoneLabel("down", "NEB")).toBe("Split below NEB");
    expect(zoneLabel("middle", "NEB")).toBe("Own tab after NEB");
  });

  it("reorders on the strip before the first tab whose middle the pointer is left of", () => {
    const tabs = [{ x: 0, width: 100 }, { x: 102, width: 100 }, { x: 204, width: 100 }];
    expect(stripIndex(tabs, 10)).toBe(0);
    expect(stripIndex(tabs, 60)).toBe(1);
    expect(stripIndex(tabs, 250)).toBe(2);
    expect(stripIndex(tabs, 290)).toBe(3);
  });
});

describe("Leading and Normalize", () => {
  it("leaves every pane at frame i under Leading, the rail as long as the longest", () => {
    expect(distributedAt([16, 4, 1], "leading")).toEqual({ at: [undefined, undefined, undefined], spread: [false, false, false], length: 16 });
  });

  it("stands frame k of n at k·(N − 1)/(n − 1) under Normalize", () => {
    const { at, spread, length } = distributedAt([16, 4, 6], "normalize");
    expect(length).toBe(16);
    expect(at[0]).toBeUndefined();
    expect(at[1]).toEqual([0, 5, 10, 15]);
    expect(at[2]).toEqual([0, 3, 6, 9, 12, 15]);
    expect(spread).toEqual([true, true, true]);
    // Not a whole number apart: frame 1 of 3 on a rail of 4 stands at 1.5.
    expect(spreadAt(3, 4)).toEqual([0, 1.5, 3]);
    expect(spreadAt(1, 8)).toEqual([0]);
  });

  it("lands exactly on the rail's last position for every run length", () => {
    for (let length = 2; length <= 200; length += 7) {
      for (let count = 2; count < length; count += 3) expect(spreadAt(count, length)!.at(-1)).toBe(length - 1);
    }
  });

  it("lets align override both, and reach past the rail", () => {
    const { at, spread, length } = distributedAt([4, 3], "normalize", [undefined, [0, 5, 10]]);
    expect(length).toBe(11);
    expect(at[1]).toEqual([0, 5, 10]);
    expect(at[0]).toEqual([0, 10 / 3, 20 / 3, 10]);
    expect(spread).toEqual([true, false]);
  });

  it("glides a Normalized pane between two of its frames, and never holds it past its end", () => {
    const at = spreadAt(3, 4);
    expect(placeOnPlayhead(at, 3, 1)).toEqual({ from: 0, to: 1, phase: 1 / 1.5 });
    expect(placeOnPlayhead(at, 3, 1.5)).toEqual({ frame: 1, held: false });
    expect(placeOnPlayhead(at, 3, 3)).toEqual({ frame: 2, held: false });
  });

  it("holds a Leading pane's last frame past its end", () => {
    expect(placeOnPlayhead(undefined, 3, 5)).toEqual({ frame: 2, held: true });
  });

  it("measures a Normalized pane's span as the rail's length", () => {
    const scene = { frames: { count: 4 } } as unknown as PaneEntry["scene"];
    expect(paneFrames({ scene, at: spreadAt(4, 16) }).span).toBe(16);
  });
});
