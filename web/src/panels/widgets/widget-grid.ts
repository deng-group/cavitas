/**
 * The scene's grid, and where each widget of the set in use stands on it (`spec/panel/widgets.md`).
 *
 * The grid's cell is the corner row's button and its gap, so a widget lines up with every button already over the
 * scene; it starts at the corner row's inset on all four sides. Its columns are quarter cells, so a capsule spans as
 * many as its name and value need and fills them, and every two widgets side by side stand one gap apart. A cell under any of the scene's own controls (the
 * corner rows, the playhead, the axes, the caption) is blocked. A widget is one cell tall and as many wide as its name
 * and value need. One placed by hand keeps its count of cells from the corner it was dropped nearest; one with no cell
 * yet is laid along the foot from the trailing corner on a tall scene, and down the trailing edge on a short one. When
 * the scene is too small for some, they fold into a "+N" capsule.
 */
import { CORNER_GAP } from "../../lib/pointer";
import type { Widget, WidgetCorner } from "../../settings/widget-sets";

/** The corner row's button and the gap between its buttons, in CSS pixels: the grid's cell is their sum. */
export const SLOT = 36;
export const GAP = CORNER_GAP;
export const PITCH = SLOT + GAP;
/** Columns are a quarter of a cell, so capsules of any width stand a gap apart; every fourth column is a button's. */
export const QUARTERS = 4;
export const UNIT = PITCH / QUARTERS;
/** At or above this scene height, widgets with no cell are laid along the foot; below it, down the trailing edge. */
export const ROW_FROM_HEIGHT = 420;
/** Under this many CSS pixels on the scene's shorter side no widget is drawn. */
export const SMALLEST_SCENE = 200;
/** The "+N" capsule's width. */
export const MORE_WIDTH = 44;

export interface Grid {
  columns: number;
  rows: number;
  /** The first cell's top-left corner, from the scene's top-left, in CSS pixels. */
  inset: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A widget where it stands: its first cell, and how many cells it spans. */
export interface Cell {
  column: number;
  row: number;
  span: number;
}

export function gridFor(width: number, height: number, inset: number): Grid {
  return {
    columns: Math.max(0, Math.floor((width - inset * 2 + GAP) / UNIT)),
    rows: Math.max(0, Math.floor((height - inset * 2 + GAP) / PITCH)),
    inset,
  };
}

export function spanOf(width: number): number {
  return Math.max(QUARTERS, Math.ceil((width + GAP) / UNIT));
}

/** A cell's box, in CSS pixels from the scene's top-left. */
export function cellBox(grid: Grid, cell: Cell): Rect {
  const left = grid.inset + cell.column * UNIT;
  const top = grid.inset + cell.row * PITCH;
  return { left, top, right: left + cell.span * UNIT - GAP, bottom: top + SLOT };
}

/** The cells any of `rects` covers, as `column,row` keys. */
export function blockedCells(grid: Grid, rects: readonly Rect[]): Set<string> {
  const blocked = new Set<string>();
  for (const rect of rects) {
    for (let column = 0; column < grid.columns; column += 1) {
      for (let row = 0; row < grid.rows; row += 1) {
        const box = cellBox(grid, { column, row, span: 1 });
        if (box.left < rect.right && box.right > rect.left && box.top < rect.bottom && box.bottom > rect.top) blocked.add(`${column},${row}`);
      }
    }
  }
  return blocked;
}

/** Where a widget kept against a corner stands on this grid, before any clash is settled. */
export function fromCorner(grid: Grid, at: NonNullable<Widget["at"]>, span: number): Cell {
  const right = at.corner.endsWith("right");
  const bottom = at.corner.startsWith("bottom");
  return {
    column: right ? grid.columns - at.column - span : at.column,
    row: bottom ? grid.rows - 1 - at.row : at.row,
    span,
  };
}

/** A cell dropped on, kept against the corner of the grid it is nearest. */
export function toCorner(grid: Grid, cell: Cell): NonNullable<Widget["at"]> {
  const right = cell.column + cell.span / 2 > grid.columns / 2;
  const bottom = cell.row + 0.5 > grid.rows / 2;
  const corner = `${bottom ? "bottom" : "top"}-${right ? "right" : "left"}` as WidgetCorner;
  return {
    corner,
    column: right ? grid.columns - cell.column - cell.span : cell.column,
    row: bottom ? grid.rows - 1 - cell.row : cell.row,
  };
}

function fits(grid: Grid, taken: Set<string>, cell: Cell): boolean {
  if (cell.column < 0 || cell.row < 0 || cell.column + cell.span > grid.columns || cell.row >= grid.rows) return false;
  for (let column = cell.column; column < cell.column + cell.span; column += 1) if (taken.has(`${column},${cell.row}`)) return false;
  return true;
}

function take(taken: Set<string>, cell: Cell): void {
  for (let column = cell.column; column < cell.column + cell.span; column += 1) taken.add(`${column},${cell.row}`);
}

/** The free cell for `span` nearest `wanted`, counting a row as two cells' distance; null when none is free. */
export function nearestFree(grid: Grid, taken: Set<string>, wanted: Cell): Cell | null {
  let best: Cell | null = null;
  let distance = Infinity;
  for (let row = 0; row < grid.rows; row += 1) {
    for (let column = 0; column + wanted.span <= grid.columns; column += 1) {
      const cell = { column, row, span: wanted.span };
      const away = Math.abs(column - wanted.column) + 2 * QUARTERS * Math.abs(row - wanted.row);
      if (away < distance && fits(grid, taken, cell)) {
        best = cell;
        distance = away;
      }
    }
  }
  return best;
}

/**
 * Lays widgets of these spans in order as lines, on cells not in `taken`; null when they do not all fit. On a tall
 * scene the lines are rows aligned to the trailing edge, filled from the foot upward with the last widget nearest the
 * corner, so every row and the rows together read in the set's order; on a short one they are lanes down the trailing
 * edge, filled from the top, a lane further in when one is full.
 */
function flow(grid: Grid, taken: Set<string>, spans: readonly number[], tall: boolean): Cell[] | null {
  const busy = new Set(taken);
  const cells: Cell[] = new Array(spans.length);
  if (tall) {
    let row = grid.rows - 1;
    let cursor = grid.columns;
    for (let index = spans.length - 1; index >= 0; index -= 1) {
      let cell: Cell | null = null;
      while (!cell && row >= 0) {
        for (let column = cursor - spans[index]; column >= 0 && !cell; column -= 1) {
          if (fits(grid, busy, { column, row, span: spans[index] })) cell = { column, row, span: spans[index] };
        }
        if (!cell) { row -= 1; cursor = grid.columns; }
      }
      if (!cell) return null;
      take(busy, cell);
      cells[index] = cell;
      cursor = cell.column;
    }
    return cells;
  }
  const lane = Math.max(...spans);
  let right = grid.columns;
  let row = 0;
  for (let index = 0; index < spans.length; index += 1) {
    let cell: Cell | null = null;
    while (!cell && right - lane >= 0) {
      const candidate = { column: right - spans[index], row, span: spans[index] };
      if (row >= grid.rows) { right -= lane; row = 0; continue; }
      if (fits(grid, busy, candidate)) cell = candidate;
      row += 1;
    }
    if (!cell) return null;
    take(busy, cell);
    cells[index] = cell;
  }
  return cells;
}

export interface Layout {
  /** Each drawn widget's key and cell, in the set's order. */
  placed: { key: string; cell: Cell }[];
  /** The keys that did not fit. */
  folded: string[];
  /** Where the "+N" capsule stands when something folded. */
  more: Cell | null;
}

/**
 * Every widget's cell: those placed by hand first, each at its own cell or the nearest free one, then the rest laid in
 * the set's order by `flow`, as many as fit, with the "+N" capsule after them when some do not.
 */
export function placeWidgets(grid: Grid, blocked: Set<string>, widgets: readonly Widget[], widths: readonly number[], height: number): Layout {
  const empty: Layout = { placed: [], folded: widgets.map((widget) => widget.key), more: null };
  if (Math.min(grid.columns * PITCH, height) < SMALLEST_SCENE || !grid.columns || !grid.rows) return empty;
  const tall = height >= ROW_FROM_HEIGHT;
  const taken = new Set(blocked);
  const cells = new Map<string, Cell>();
  const folded: string[] = [];
  widgets.forEach((widget, index) => {
    if (!widget.at) return;
    const span = spanOf(widths[index]);
    const wanted = fromCorner(grid, widget.at, span);
    const cell = fits(grid, taken, wanted) ? wanted : nearestFree(grid, taken, wanted);
    if (!cell) {
      folded.push(widget.key);
      return;
    }
    take(taken, cell);
    cells.set(widget.key, cell);
  });
  const unplaced = widgets.map((widget, index) => ({ widget, index })).filter(({ widget }) => !cells.has(widget.key) && !folded.includes(widget.key));
  // As many as fit in the set's order, with "+N" after them when some do not; the last are the ones that fold.
  let more: Cell | null = null;
  for (let count = unplaced.length; count >= 0; count -= 1) {
    const spans = unplaced.slice(0, count).map((entry) => spanOf(widths[entry.index]));
    const folding = count < unplaced.length || folded.length > 0;
    const laid = flow(grid, taken, folding ? [...spans, spanOf(MORE_WIDTH)] : spans, tall);
    if (!laid) continue;
    unplaced.slice(0, count).forEach((entry, at) => cells.set(entry.widget.key, laid[at]));
    for (const entry of unplaced.slice(count)) folded.push(entry.widget.key);
    if (folding) more = laid[count];
    break;
  }
  if (!more && cells.size + folded.length < widgets.length) {
    for (const entry of unplaced) if (!cells.has(entry.widget.key) && !folded.includes(entry.widget.key)) folded.push(entry.widget.key);
  }
  const order = widgets.map((widget) => widget.key);
  folded.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const placed = widgets.filter((widget) => cells.has(widget.key)).map((widget) => ({ key: widget.key, cell: cells.get(widget.key)! }));
  return { placed, folded, more };
}
