/**
 * Where the panes of a split page stand: a tree of rows and columns.
 *
 * A leaf names a pane by its index in the page's list; a split lays its
 * children along one direction with `sizes` summing to one. Two panes side by
 * side is the commonest tree and one pane is the degenerate one. Every edit
 * here returns a new tree in normal form — no split with fewer than two
 * children, no split directly inside a split of its own direction — so the
 * shape the shell draws is always the simplest one that says the same thing.
 */

export type Direction = "row" | "column";
export interface PaneLeaf {
  pane: number;
}
export interface SplitNode {
  split: Direction;
  sizes: number[];
  children: LayoutNode[];
}
export type LayoutNode = PaneLeaf | SplitNode;

/** The smallest share one child of a split may be dragged down to. */
export const MIN_SHARE = 0.08;

export function isPane(node: LayoutNode): node is PaneLeaf {
  return "pane" in node;
}

export function panesIn(node: LayoutNode): number[] {
  return isPane(node) ? [node.pane] : node.children.flatMap(panesIn);
}

export function evenRow(count: number): LayoutNode {
  if (count === 1) return { pane: 0 };
  return {
    split: "row",
    sizes: Array.from({ length: count }, () => 1 / count),
    children: Array.from({ length: count }, (_, pane) => ({ pane })),
  };
}

function normalized(sizes: number[]): number[] {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  return total > 0 ? sizes.map((size) => size / total) : sizes.map(() => 1 / sizes.length);
}

/** The same tree in normal form. */
export function normalize(node: LayoutNode): LayoutNode {
  if (isPane(node)) return node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, index) => {
    const simple = normalize(child);
    const share = node.sizes[index];
    if (!isPane(simple) && simple.split === node.split) {
      simple.children.forEach((grandchild, inner) => {
        children.push(grandchild);
        sizes.push(share * simple.sizes[inner]);
      });
    } else {
      children.push(simple);
      sizes.push(share);
    }
  });
  if (children.length === 1) return children[0];
  return { split: node.split, sizes: normalized(sizes), children };
}

/**
 * A layout as Python wrote it, checked against the panes the page holds.
 *
 * Refused by name rather than repaired: a layout that names a pane twice or
 * leaves one out is a mistake in the call that built it, and drawing some other
 * arrangement would hide it.
 */
export function parseLayout(raw: unknown, count: number): LayoutNode {
  const seen = new Set<number>();
  const walk = (value: unknown, where: string): LayoutNode => {
    if (typeof value !== "object" || value === null) throw new Error(`${where} is not a layout node`);
    const record = value as Record<string, unknown>;
    if ("pane" in record) {
      const pane = record.pane;
      if (typeof pane !== "number" || !Number.isInteger(pane) || pane < 0 || pane >= count) {
        throw new Error(`${where} names pane ${String(pane)}, and the page holds ${count}`);
      }
      if (seen.has(pane)) throw new Error(`${where} names pane ${pane} a second time`);
      seen.add(pane);
      return { pane };
    }
    const split = record.split;
    if (split !== "row" && split !== "column") throw new Error(`${where}.split is neither row nor column`);
    const children = record.children;
    if (!Array.isArray(children) || children.length === 0) throw new Error(`${where} has no children`);
    const sizes = Array.isArray(record.sizes) ? record.sizes : children.map(() => 1);
    if (sizes.length !== children.length || sizes.some((size) => typeof size !== "number" || !(size > 0))) {
      throw new Error(`${where}.sizes needs one positive number per child`);
    }
    return {
      split,
      sizes: normalized(sizes as number[]),
      children: children.map((child, index) => walk(child, `${where}.children[${index}]`)),
    };
  };
  const tree = walk(raw, "layout");
  if (seen.size !== count) throw new Error(`layout places ${seen.size} of the page's ${count} panes`);
  return normalize(tree);
}

/** The tree without one pane, or null when that pane was all of it. */
export function removePane(node: LayoutNode, pane: number): LayoutNode | null {
  if (isPane(node)) return node.pane === pane ? null : node;
  const children: LayoutNode[] = [];
  const sizes: number[] = [];
  node.children.forEach((child, index) => {
    const kept = removePane(child, pane);
    if (kept === null) return;
    children.push(kept);
    sizes.push(node.sizes[index]);
  });
  if (children.length === 0) return null;
  return normalize({ split: node.split, sizes: normalized(sizes), children });
}

/**
 * The layout with only the shown panes in it. A pane put away takes its share
 * with it and its neighbours divide it between them, so drawing it again puts
 * it back where Python placed it.
 */
export function prune(home: LayoutNode, shown: readonly boolean[]): LayoutNode {
  let layout: LayoutNode | null = home;
  for (let pane = 0; pane < shown.length && layout; pane += 1) {
    if (!shown[pane]) layout = removePane(layout, pane);
  }
  return layout ?? home;
}

/** Panes in rows of equal cells, filled along each row before the next. */
export interface Grid {
  rows: number;
  columns: number;
}

/**
 * Every grid that holds `count` panes with nothing to spare: one row fewer or
 * one column fewer would not hold them. Widest first.
 */
export function gridsFor(count: number): Grid[] {
  const grids: Grid[] = [];
  for (let columns = count; columns >= 1; columns -= 1) {
    const rows = Math.ceil(count / columns);
    if (rows * (columns - 1) < count) grids.push({ rows, columns });
  }
  return grids;
}

/** The grid nearest `grid` that holds `count` panes with nothing to spare, keeping its columns where it can. */
export function fitGrid(grid: Grid, count: number): Grid {
  const rows = Math.ceil(count / Math.max(1, Math.min(grid.columns, count)));
  return { rows, columns: Math.ceil(count / rows) };
}

/** `panes` in `grid`, row by row; a last row short of cells shares the width between the panes it has. */
export function gridLayout(panes: readonly number[], grid: Grid): LayoutNode {
  const rows: LayoutNode[] = [];
  for (let start = 0; start < panes.length; start += grid.columns) {
    const cells = panes.slice(start, start + grid.columns);
    rows.push({ split: "row", sizes: cells.map(() => 1 / cells.length), children: cells.map((pane) => ({ pane })) });
  }
  return normalize({ split: "column", sizes: rows.map(() => 1 / rows.length), children: rows });
}

/** The grid a layout already is, when it is one: a single row, a single column, or rows of equal length. */
export function gridOf(layout: LayoutNode): Grid | null {
  if (isPane(layout)) return { rows: 1, columns: 1 };
  if (layout.children.every(isPane)) {
    const count = layout.children.length;
    return layout.split === "row" ? { rows: 1, columns: count } : { rows: count, columns: 1 };
  }
  if (layout.split !== "column") return null;
  const widths = layout.children.map((row) => (isPane(row) ? 1 : row.children.every(isPane) ? row.children.length : 0));
  const columns = widths[0];
  const holds = columns > 1 && widths.every((width, index) => width === columns || (index === widths.length - 1 && width > 0 && width < columns));
  return holds ? { rows: widths.length, columns } : null;
}

/**
 * Move the divider after child `index` of the split at `path` so that child's
 * leading edge-to-divider share becomes `share` of the pair it separates.
 */
export function resizeSplit(
  root: LayoutNode,
  path: readonly number[],
  index: number,
  share: number,
): LayoutNode {
  const edit = (node: LayoutNode, depth: number): LayoutNode => {
    if (isPane(node)) return node;
    if (depth < path.length) {
      const at = path[depth];
      return { ...node, children: node.children.map((child, i) => (i === at ? edit(child, depth + 1) : child)) };
    }
    const pair = node.sizes[index] + node.sizes[index + 1];
    const floor = Math.min(MIN_SHARE, pair / 2);
    const first = Math.max(floor, Math.min(pair - floor, share * pair));
    const sizes = node.sizes.slice();
    sizes[index] = first;
    sizes[index + 1] = pair - first;
    return { ...node, sizes };
  };
  return edit(root, 0);
}

/** The split at `path` back to equal shares, leaving every other split alone. */
export function evenSplitAt(root: LayoutNode, path: readonly number[]): LayoutNode {
  const edit = (node: LayoutNode, depth: number): LayoutNode => {
    if (isPane(node)) return node;
    if (depth === path.length) return { ...node, sizes: node.children.map(() => 1 / node.children.length) };
    const at = path[depth];
    return { ...node, children: node.children.map((child, i) => (i === at ? edit(child, depth + 1) : child)) };
  };
  return edit(root, 0);
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The line between two children of one split, and the split it belongs to. */
export interface Divider {
  path: number[];
  index: number;
  direction: Direction;
  /** The gutter itself. */
  rect: Rect;
  /** Where the pair it separates begins along the split, and how long the pair is. */
  start: number;
  span: number;
  /** The first of the pair's share of the two. */
  share: number;
}

/**
 * Every pane's rectangle and every divider's, for a box and a gutter width.
 *
 * Measured rather than laid out by the browser because a pane's frame must
 * never move in the document: a frame that is reparented reloads, and a pane
 * dragged to a new place would come back with its camera and its poses lost.
 * So every frame stands in one flat layer and is placed by these numbers.
 */
export function layoutRects(
  root: LayoutNode,
  box: Rect,
  gutter: number,
  lead = 0,
): { panes: Map<number, Rect>; dividers: Divider[] } {
  if (lead > 0) {
    // The page's rail stands down the left edge, and a pane behind it can use
    // none of that strip. So the shares are shares of what is left of it, and a
    // pane on that edge is given the strip on top of its share: it is wider by
    // exactly what the rail takes, and has as much free as the others.
    const inner = layoutRects(root, { ...box, x: box.x + lead, width: Math.max(0, box.width - lead) }, gutter);
    for (const rect of inner.panes.values()) {
      if (rect.x === box.x + lead) {
        rect.x = box.x;
        rect.width += lead;
      }
    }
    return inner;
  }
  const panes = new Map<number, Rect>();
  const dividers: Divider[] = [];
  const walk = (node: LayoutNode, rect: Rect, path: number[]) => {
    if (isPane(node)) {
      panes.set(node.pane, rect);
      return;
    }
    const along = node.split === "row";
    const length = along ? rect.width : rect.height;
    const origin = along ? rect.x : rect.y;
    const free = Math.max(0, length - gutter * (node.children.length - 1));
    let at = origin;
    const starts: number[] = [];
    const lengths: number[] = [];
    node.children.forEach((child, index) => {
      const size = Math.round(node.sizes[index] * free);
      const last = index === node.children.length - 1;
      const extent = last ? origin + length - at : size;
      starts.push(at);
      lengths.push(extent);
      const childRect = along
        ? { x: at, y: rect.y, width: extent, height: rect.height }
        : { x: rect.x, y: at, width: rect.width, height: extent };
      walk(child, childRect, [...path, index]);
      at += extent + gutter;
    });
    for (let index = 0; index + 1 < node.children.length; index += 1) {
      const line = starts[index] + lengths[index];
      dividers.push({
        path,
        index,
        direction: node.split,
        rect: along
          ? { x: line, y: rect.y, width: gutter, height: rect.height }
          : { x: rect.x, y: line, width: rect.width, height: gutter },
        start: starts[index],
        span: lengths[index] + lengths[index + 1],
        share: node.sizes[index] / (node.sizes[index] + node.sizes[index + 1]),
      });
    }
  };
  walk(root, box, []);
  return { panes, dividers };
}
