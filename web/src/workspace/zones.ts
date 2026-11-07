/**
 * Where a dragged tab, or a file dropped from the Finder, lands over a group (`spec/desktop/workspace.md`).
 *
 * The outer 18% of each edge splits that way; the middle stands the tab alone in the strip, just after that split. Never wider: VS Code's larger target
 * split on accidental drags.
 */
import type { Rect } from "../shell/layout";
import type { Side } from "./model";

/** How far in from an edge, as a share of the group's size, a drop still splits that way. */
export const EDGE = 0.18;

export type Zone = Side | "middle";

/** The zone of `rect` under `point`, or null when the point is outside it. The nearest edge wins in a corner. */
export function zoneAt(rect: Rect, point: { x: number; y: number }): Zone | null {
  if (rect.width <= 0 || rect.height <= 0) return null;
  const across = (point.x - rect.x) / rect.width;
  const down = (point.y - rect.y) / rect.height;
  if (across < 0 || across > 1 || down < 0 || down > 1) return null;
  const edges: [Zone, number][] = [
    ["left", across],
    ["right", 1 - across],
    ["up", down],
    ["down", 1 - down],
  ];
  const [side, distance] = edges.reduce((best, edge) => (edge[1] < best[1] ? edge : best));
  return distance < EDGE ? side : "middle";
}

/** What the drop overlay covers for a zone: the half a new group would take, or the whole group to join. */
export function zoneRect(rect: Rect, zone: Zone): Rect {
  const halfWidth = rect.width / 2;
  const halfHeight = rect.height / 2;
  switch (zone) {
    case "left":
      return { ...rect, width: halfWidth };
    case "right":
      return { ...rect, x: rect.x + halfWidth, width: rect.width - halfWidth };
    case "up":
      return { ...rect, height: halfHeight };
    case "down":
      return { ...rect, y: rect.y + halfHeight, height: rect.height - halfHeight };
    default:
      return rect;
  }
}

/** Where in a strip of tabs, whose boxes are `tabs` left to right, a drop at `x` inserts: before the first tab whose middle it is left of. */
export function stripIndex(tabs: readonly { x: number; width: number }[], x: number): number {
  const index = tabs.findIndex((tab) => x < tab.x + tab.width / 2);
  return index < 0 ? tabs.length : index;
}

/** The words the drop overlay names its target with. */
export function zoneLabel(zone: Zone, title: string): string {
  switch (zone) {
    case "left":
      return `Split left of ${title}`;
    case "right":
      return `Split right of ${title}`;
    case "up":
      return `Split above ${title}`;
    case "down":
      return `Split below ${title}`;
    default:
      return `Own tab after ${title}`;
  }
}
