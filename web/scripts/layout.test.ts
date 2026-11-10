import { describe, expect, it } from "vitest";
import {
  evenRow,
  fitGrid,
  gridLayout,
  gridOf,
  gridsFor,
  layoutRects,
  normalize,
  panesIn,
  parseLayout,
  prune,
  removePane,
  resizeSplit,
  type LayoutNode,
} from "../src/shell/layout";

const twoByOne: LayoutNode = {
  split: "row",
  sizes: [0.5, 0.5],
  children: [{ pane: 0 }, { split: "column", sizes: [0.5, 0.5], children: [{ pane: 1 }, { pane: 2 }] }],
};

describe("split layout", () => {
  it("reads the tree Python wrote and normalizes its sizes", () => {
    const tree = parseLayout({ split: "row", sizes: [3, 1], children: [{ pane: 0 }, { pane: 1 }] }, 2);
    expect(tree).toEqual({ split: "row", sizes: [0.75, 0.25], children: [{ pane: 0 }, { pane: 1 }] });
  });

  it("refuses a layout that names a pane twice or leaves one out", () => {
    expect(() => parseLayout({ split: "row", children: [{ pane: 0 }, { pane: 0 }] }, 2)).toThrow(/second time/);
    expect(() => parseLayout({ pane: 0 }, 2)).toThrow(/places 1 of the page's 2/);
    expect(() => parseLayout({ split: "diagonal", children: [{ pane: 0 }] }, 1)).toThrow(/neither row nor column/);
  });

  it("flattens a split inside a split of its own direction", () => {
    const nested: LayoutNode = {
      split: "row",
      sizes: [0.5, 0.5],
      children: [{ pane: 0 }, { split: "row", sizes: [0.5, 0.5], children: [{ pane: 1 }, { pane: 2 }] }],
    };
    expect(normalize(nested)).toEqual({
      split: "row",
      sizes: [0.5, 0.25, 0.25],
      children: [{ pane: 0 }, { pane: 1 }, { pane: 2 }],
    });
  });

  it("collapses a split left holding one pane", () => {
    expect(removePane(evenRow(2), 1)).toEqual({ pane: 0 });
    expect(removePane({ pane: 0 }, 0)).toBeNull();
  });

  it("draws only the shown panes, and a pane put away gives its share to its neighbours", () => {
    expect(prune(twoByOne, [true, true, false])).toEqual({
      split: "row",
      sizes: [0.5, 0.5],
      children: [{ pane: 0 }, { pane: 1 }],
    });
    expect(prune(twoByOne, [false, true, true])).toEqual({
      split: "column",
      sizes: [0.5, 0.5],
      children: [{ pane: 1 }, { pane: 2 }],
    });
    expect(prune(evenRow(3), [true, false, true])).toEqual({
      split: "row",
      sizes: [0.5, 0.5],
      children: [{ pane: 0 }, { pane: 2 }],
    });
  });

  it("puts a pane drawn again back where the home layout had it", () => {
    const hidden = prune(twoByOne, [true, false, true]);
    expect(panesIn(hidden)).toEqual([0, 2]);
    expect(prune(twoByOne, [true, true, true])).toEqual(twoByOne);
  });

  it("keeps the home layout when nothing would be left", () => {
    expect(prune(evenRow(2), [false, false])).toEqual(evenRow(2));
  });

  it("keeps a dragged divider off the ends of the pair it separates", () => {
    const resized = resizeSplit(evenRow(2), [], 0, 0.99) as { sizes: number[] };
    expect(resized.sizes[0]).toBeCloseTo(0.92);
    expect(resized.sizes[0] + resized.sizes[1]).toBeCloseTo(1);
  });

  it("resizes a split nested down a path", () => {
    const resized = resizeSplit(twoByOne, [1], 0, 0.25) as { children: { sizes: number[] }[] };
    expect(resized.children[1].sizes).toEqual([0.25, 0.75]);
  });
});

describe("pane rectangles", () => {
  it("shares a row between its panes around a one-pixel gutter", () => {
    const { panes, dividers } = layoutRects(evenRow(2), { x: 0, y: 0, width: 801, height: 600 }, 1);
    expect(panes.get(0)).toEqual({ x: 0, y: 0, width: 400, height: 600 });
    expect(panes.get(1)).toEqual({ x: 401, y: 0, width: 400, height: 600 });
    expect(dividers).toHaveLength(1);
    expect(dividers[0]).toMatchObject({ path: [], index: 0, direction: "row", start: 0, span: 800 });
  });

  it("tiles a nested column without a pixel lost or doubled", () => {
    const { panes } = layoutRects(twoByOne, { x: 0, y: 0, width: 1001, height: 501 }, 1);
    const right = [panes.get(1)!, panes.get(2)!];
    expect(right[0].y + right[0].height + 1).toBe(right[1].y);
    expect(right[1].y + right[1].height).toBe(501);
    expect(panes.get(0)!.width + 1 + right[0].width).toBe(1001);
  });

  it("gives every pane of an even row one width, the rail taking none of it", () => {
    const { panes } = layoutRects(evenRow(3), { x: 0, y: 0, width: 961, height: 500 }, 1);
    const widths = [0, 1, 2].map((pane) => panes.get(pane)!.width);
    expect(panes.get(0)!.x).toBe(0);
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
    expect(panes.get(2)!.x + widths[2]).toBe(961);
  });

  it("gives each divider the share of the pair before it", () => {
    const { dividers } = layoutRects(resizeSplit(evenRow(2), [], 0, 0.3), { x: 0, y: 0, width: 1001, height: 500 }, 1);
    expect(dividers[0].share).toBeCloseTo(0.3);
  });

  it("offers every grid that holds the panes with no row or column to spare", () => {
    const named = (count: number) => gridsFor(count).map((grid) => `${grid.rows}x${grid.columns}`);
    expect(named(1)).toEqual(["1x1"]);
    expect(named(3)).toEqual(["1x3", "2x2", "3x1"]);
    expect(named(4)).toEqual(["1x4", "2x2", "4x1"]);
    expect(named(5)).toEqual(["1x5", "2x3", "3x2", "5x1"]);
  });

  it("fits a chosen grid to fewer panes by keeping its columns where it can", () => {
    expect(fitGrid({ rows: 2, columns: 2 }, 4)).toEqual({ rows: 2, columns: 2 });
    expect(fitGrid({ rows: 2, columns: 2 }, 3)).toEqual({ rows: 2, columns: 2 });
    expect(fitGrid({ rows: 2, columns: 2 }, 2)).toEqual({ rows: 1, columns: 2 });
    expect(fitGrid({ rows: 1, columns: 4 }, 3)).toEqual({ rows: 1, columns: 3 });
    expect(fitGrid({ rows: 4, columns: 1 }, 2)).toEqual({ rows: 2, columns: 1 });
  });

  it("lays panes out row by row, and reads the grid back off the tree", () => {
    const square = gridLayout([0, 1, 2, 3], { rows: 2, columns: 2 });
    expect(square).toEqual({
      split: "column",
      sizes: [0.5, 0.5],
      children: [
        { split: "row", sizes: [0.5, 0.5], children: [{ pane: 0 }, { pane: 1 }] },
        { split: "row", sizes: [0.5, 0.5], children: [{ pane: 2 }, { pane: 3 }] },
      ],
    });
    expect(gridOf(square)).toEqual({ rows: 2, columns: 2 });
    const short = gridLayout([0, 2, 3], { rows: 2, columns: 2 });
    expect(panesIn(short)).toEqual([0, 2, 3]);
    expect(gridOf(short)).toEqual({ rows: 2, columns: 2 });
    expect(gridOf(gridLayout([1, 3], { rows: 1, columns: 2 }))).toEqual({ rows: 1, columns: 2 });
    expect(gridOf(gridLayout([0, 1, 2], { rows: 3, columns: 1 }))).toEqual({ rows: 3, columns: 1 });
    expect(gridOf(twoByOne)).toBeNull();
  });
});
