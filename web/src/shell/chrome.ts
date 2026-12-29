import { CORNER_GAP } from "../lib/pointer";
import type { Rect } from "./layout";

/**
 * Where a split page's own chrome stands over its panes, worked out rather
 * than read back off the page.
 *
 * The row along the top — the list's button, the transport, the frame arrows,
 * the window's control and the page's settings — is a line of fixed boxes from
 * the corner, so where it ends is a sum of the widths of the pieces it keeps.
 * Measuring its end off the page after every render made the answer a render
 * behind the fold it was deciding, and needed slack to stop it flickering; a
 * sum has no such lag. Only the pieces' own widths are measured, since the
 * transport grows a readout while it plays.
 *
 * Every number is px. The pane is told them and places its corner from them,
 * so the row and each pane's buttons stand on one line whatever each
 * document's own `rem` resolves to.
 */

/** Where a corner's floating controls begin: the inset, a hairline and the header's padding. */
export const CORNER = 12 + 1 + 7;
export const BUTTON = 36;
export const GAP = CORNER_GAP;

/** A pane's own top-right buttons — the fill badge and the panel's toggle — with the gap before them. */
const PANE_CORNER = CORNER + BUTTON * 2 + GAP * 2;

/**
 * The row's pieces a short row puts away, in the order it puts them away: the
 * frame arrows, whose keys still step, then the window's control, then the
 * transport, which the page's settings carry once they are gone.
 */
export const FOLDS = ["steps", "window", "transport"] as const;

/** What one pane is told: how far the page's chrome reaches into it, in its own px. */
export interface PaneInset extends ChromeInset {
  /** How far up the page's list covers it where the list is a drawer along the page's foot. */
  foot: number;
  /** Whether it stands on the page's foot, where the rail ends above its drawer and leaves it the whole width. */
  low: boolean;
}

/** How far the row, the list beside the scene and the rail reach into a pane. */
export interface ChromeInset {
  /** The strip down the left that the list, or the rail, takes. */
  edge: number;
  /** The strip the rail alone takes: the part of the pane that is never free, open list or not. */
  rail: number;
  /** How far down the row reaches, gap included; 0 where the row is not over the pane. */
  top: number;
  /** How far across the row reaches, gap included; 0 where the row is not over the pane. */
  reach: number;
  /** Whether the row would stand on the pane's own corner buttons, which then go below it. */
  corner: boolean;
}

export interface ChromeInput {
  /** Each pane's rectangle on the page, or undefined for one not drawn. */
  panes: (Rect | undefined)[];
  /** Whether each pane's panel is open as its whole free band. */
  sheets: boolean[];
  /** Where the list ends when it is open, or the rail when it is shut. */
  edge: number;
  /** Where the rail ends, list open or not. */
  rail: number;
  /** The width of each piece in `FOLDS`, 0 for a piece the page does not have. */
  pieces: readonly number[];
}

export interface ChromePlan {
  /** How many of `FOLDS` the row has put away. */
  folded: number;
  /** Whether the row has put away everything but the list's button, for a sheet under it. */
  covered: boolean;
  insets: ChromeInset[];
}

const ROW_BOTTOM = CORNER + BUTTON;

/** Where the row ends with its first `folded` pieces put away: the list's button, the pieces kept, the settings. */
function rowEnd(pieces: readonly number[], folded: number): number {
  const kept = pieces.slice(folded).reduce((sum, width) => sum + (width > 0 ? width + GAP : 0), 0);
  return CORNER + BUTTON + GAP + kept + BUTTON;
}

function under(rect: Rect | undefined, right: number): rect is Rect {
  return rect !== undefined && rect.y < ROW_BOTTOM && rect.x < right;
}

function onCorner(rect: Rect | undefined, right: number): boolean {
  return under(rect, right) && right + PANE_CORNER > rect.x + rect.width;
}

export function layoutChrome({ panes, sheets, edge, rail, pieces }: ChromeInput): ChromePlan {
  let folded = 0;
  while (folded < FOLDS.length && panes.some((rect) => onCorner(rect, rowEnd(pieces, folded)))) folded += 1;
  const right = rowEnd(pieces, folded);
  const sheetUnder = (index: number) => sheets[index] === true && under(panes[index], right) && right > edge;
  const covered = panes.some((_, index) => sheetUnder(index));
  const insets = panes.map((rect, index): ChromeInset => {
    const row = under(rect, right) && !sheetUnder(index);
    return {
      edge: rect && edge > rect.x ? edge - rect.x + GAP : 0,
      rail: rect && rail > rect.x ? rail - rect.x + GAP : 0,
      top: row ? ROW_BOTTOM - rect.y + GAP : 0,
      reach: row ? right - rect.x + GAP : 0,
      corner: row && onCorner(rect, right),
    };
  });
  return { folded, covered, insets };
}
