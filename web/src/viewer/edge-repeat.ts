/**
 * Growing and shrinking the repeat by dragging the lattice box's outer edges (`spec/panel/edge-repeat.md`).
 *
 * A pointer resting on one of the twelve edges of the drawn block of cells turns into an arrow pointing out of the
 * block towards the next cell beside the edge on screen, and once a face is taken it points along that face. Pressed there, the
 * edge is held by the two faces it joins; once the hand has gone `EDGE_FRICTION_PX` the face whose outward
 * direction lies closest to the drag is taken, and every cell's width the hand goes on along that direction adds a
 * cell on that face, or takes one away when the hand goes back in. The block never goes below one cell, so at one
 * cell it can only grow.
 */
import { repeatRange } from "../lib/cells";
import { cellOffset } from "../lib/math";
import type { AxisRepeat, LatticeDocument, Repeat, RepeatMode, Settings, Vec3 } from "../types";
import { cellOrigin } from "./origin";

/** How near an edge, in CSS pixels, the pointer has to be to grab it. */
export const EDGE_REACH_PX = 6;
/** A finger is broader than a cursor. */
export const EDGE_TOUCH_REACH_PX = 14;
/** How far the hand has to go before a held edge starts to move: a press on an edge alone changes nothing. */
export const EDGE_FRICTION_PX = 24;
/** As many cells along one axis as the Repeat field allows. */
export const MOST_CELLS = 9;
/** A lattice direction this short on screen points at the camera, and a drag cannot be read along it. */
const SHORTEST_AXIS_PX = 4;
/** An edge this short on screen is seen end on, and its arrow points between the two faces it joins. */
const END_ON_EDGE_PX = 12;

export const REPEAT_AXES = ["a", "b", "c"] as const;
export type RepeatAxis = (typeof REPEAT_AXES)[number];

/** One face of the block: the axis it closes and which end of it, +1 the far end and -1 the near. */
export interface BlockFace {
  axis: 0 | 1 | 2;
  side: 1 | -1;
}

export interface BlockEdge {
  start: Vec3;
  end: Vec3;
  faces: [BlockFace, BlockFace];
}

/** The first and last cell index drawn along one axis. */
export interface CellSpan {
  low: number;
  high: number;
}

export function spanOf(repeat: AxisRepeat): CellSpan {
  const range = repeatRange(repeat);
  return { low: range[0], high: range[range.length - 1] };
}

/**
 * The repeat that draws exactly `span`, and the whole cells the lattice box moves by for it. Every cell of the block
 * is equal: the repeat keeps its mode where that mode draws the span from where the box stands, then tries the other
 * modes, and a span the box's own cell has left (its face pulled in past it) moves the box by whole cells instead, so
 * the cells under the hand stay where they are and the far face never moves.
 */
export function repeatFor(span: CellSpan, mode: RepeatMode): AxisRepeat & { shift: number } {
  const count = span.high - span.low + 1;
  const modes: RepeatMode[] = [mode, "both", "positive", "negative"];
  for (const candidate of modes) {
    const range = repeatRange({ count, mode: candidate });
    if (range[0] === span.low && range[range.length - 1] === span.high) return { count, mode: candidate, shift: 0 };
  }
  return { count, mode, shift: span.low - repeatRange({ count, mode })[0] };
}

/** The twelve outer edges of the drawn block, each with the two faces it joins. */
export function blockEdges(lattice: LatticeDocument, settings: Pick<Settings, "repeat" | "window">): BlockEdge[] {
  const origin = cellOrigin(settings);
  const bounds: [number, number][] = [];
  for (let axis = 0; axis < 3; axis += 1) {
    const span = spanOf((settings.repeat as Repeat)[REPEAT_AXES[axis]]);
    bounds.push([span.low + origin[axis], span.high + 1 + origin[axis]]);
  }
  const edges: BlockEdge[] = [];
  for (let along = 0; along < 3; along += 1) {
    const first = ((along + 1) % 3) as 0 | 1 | 2;
    const second = ((along + 2) % 3) as 0 | 1 | 2;
    for (const firstEnd of [0, 1]) {
      for (const secondEnd of [0, 1]) {
        const start: Vec3 = [0, 0, 0];
        start[first] = bounds[first][firstEnd];
        start[second] = bounds[second][secondEnd];
        start[along] = bounds[along][0];
        const end: Vec3 = [...start];
        end[along] = bounds[along][1];
        edges.push({
          start: cellOffset(lattice.matrix, start),
          end: cellOffset(lattice.matrix, end),
          faces: [
            { axis: first, side: firstEnd ? 1 : -1 },
            { axis: second, side: secondEnd ? 1 : -1 },
          ],
        });
      }
    }
  }
  return edges;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export function distanceToSegment(point: ScreenPoint, start: ScreenPoint, end: ScreenPoint): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  const along = length > 0 ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / length)) : 0;
  return Math.hypot(point.x - (start.x + along * dx), point.y - (start.y + along * dy));
}

/** The edge under `point`, nearest first, or null when none is within `reach`. */
export function edgeAt(
  edges: readonly BlockEdge[],
  project: (point: Vec3) => ScreenPoint,
  point: ScreenPoint,
  reach: number,
): BlockEdge | null {
  let nearest: BlockEdge | null = null;
  let nearestDistance = reach;
  for (const edge of edges) {
    const distance = distanceToSegment(point, project(edge.start), project(edge.end));
    if (distance <= nearestDistance) {
      nearest = edge;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/**
 * Cells a drag of `along` pixels outwards adds, negative for cells taken away: none until the hand has gone
 * `EDGE_FRICTION_PX`, then one more each `cellPx`, the first at half a cell past the friction.
 */
export function cellsDragged(along: number, cellPx: number): number {
  const past = Math.abs(along) - EDGE_FRICTION_PX;
  if (past <= 0 || cellPx <= 0) return 0;
  return Math.sign(along) * Math.floor(past / cellPx + 0.5);
}

/** The span of `start` moved by `cells` on `side`, held between one cell and `MOST_CELLS`. */
export function draggedSpan(start: CellSpan, side: 1 | -1, cells: number): CellSpan {
  if (side === 1) {
    const high = Math.min(Math.max(start.high + cells, start.low), start.low + MOST_CELLS - 1);
    return { low: start.low, high };
  }
  const low = Math.max(Math.min(start.low - cells, start.high), start.high - MOST_CELLS + 1);
  return { low, high: start.high };
}

/** A held face as the screen shows it: its outward direction and one cell's width along it, in pixels. */
interface ScreenFace extends BlockFace {
  x: number;
  y: number;
  cellPx: number;
}

export interface EdgeDrag {
  /** The hand is `dx`, `dy` CSS pixels from where it pressed. */
  move(dx: number, dy: number): void;
  end(): void;
  /** The arrow the pointer shows: out along the face taken, or out between both faces before one is. */
  cursor(): string;
}

/** The faces `edge` joins as the screen shows them, leaving out one whose direction points at the camera, and the edge itself on screen. */
function screenFaces(edge: BlockEdge, lattice: LatticeDocument, project: (point: Vec3) => ScreenPoint): { along: ScreenPoint; faces: ScreenFace[] } {
  const middle: Vec3 = [0, 1, 2].map((axis) => (edge.start[axis] + edge.end[axis]) / 2) as Vec3;
  const from = project(middle);
  const start = project(edge.start);
  const end = project(edge.end);
  const along = { x: end.x - start.x, y: end.y - start.y };
  const faces: ScreenFace[] = [];
  for (const face of edge.faces) {
    const step = lattice.matrix[face.axis];
    const to = project([0, 1, 2].map((axis) => middle[axis] + face.side * step[axis]) as Vec3);
    const cellPx = Math.hypot(to.x - from.x, to.y - from.y);
    if (cellPx >= SHORTEST_AXIS_PX) faces.push({ ...face, x: (to.x - from.x) / cellPx, y: (to.y - from.y) / cellPx, cellPx });
  }
  return { along, faces };
}

/**
 * The way out of the block from an edge running `along` on screen, a unit vector: along the face whose next cell
 * lies furthest from the edge's line, since a face seen nearly edge on runs along the line and its cell is hidden
 * behind the one beside it; between both faces' next cells when the edge itself is seen end on. Null when no face
 * can be read.
 */
function outwardFrom(along: ScreenPoint, faces: readonly ScreenFace[]): ScreenPoint | null {
  if (!faces.length) return null;
  const length = Math.hypot(along.x, along.y);
  if (length < END_ON_EDGE_PX) {
    let x = 0;
    let y = 0;
    for (const face of faces) {
      x += face.x * face.cellPx;
      y += face.y * face.cellPx;
    }
    const total = Math.hypot(x, y);
    if (total < 1e-6) return { x: faces[0].x, y: faces[0].y };
    return { x: x / total, y: y / total };
  }
  const acrossX = -along.y / length;
  const acrossY = along.x / length;
  let best = faces[0];
  let bestAway = -1;
  for (const face of faces) {
    const away = Math.abs(face.x * acrossX + face.y * acrossY) * face.cellPx;
    if (away > bestAway) {
      best = face;
      bestAway = away;
    }
  }
  return { x: best.x, y: best.y };
}

/** A CSS cursor of an arrow pointing along `direction` on screen (y down), its hotspot at its middle; `move` when there is no direction. */
export function arrowCursor(direction: ScreenPoint | null): string {
  if (!direction) return "move";
  const degrees = Math.round((Math.atan2(direction.y, direction.x) * 180) / Math.PI);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">`
    + `<path transform="rotate(${degrees} 16 16)" d="M4 13H18V7L28 16L18 25V19H4Z" fill="#000" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 16 16, move`;
}

/** The cursor a pointer resting on `edge` shows. */
export function edgeCursor(edge: BlockEdge, lattice: LatticeDocument, project: (point: Vec3) => ScreenPoint): string {
  const { along, faces } = screenFaces(edge, lattice, project);
  return arrowCursor(outwardFrom(along, faces));
}

/**
 * The drag of `edge`, writing the repeat through `setRepeat` each time the cell count under the hand changes, with
 * the whole cells the lattice box moves by since the last write. `repeat` is the repeat the drag starts from.
 */
export function edgeDrag(
  edge: BlockEdge,
  lattice: LatticeDocument,
  repeat: Repeat,
  project: (point: Vec3) => ScreenPoint,
  setRepeat: (axis: RepeatAxis, value: AxisRepeat, shift: number) => void,
): EdgeDrag {
  const { along, faces } = screenFaces(edge, lattice, project);
  let held: ScreenFace | null = null;
  let heldCursor = arrowCursor(outwardFrom(along, faces));
  let written: (AxisRepeat & { shift: number }) | null = null;
  return {
    move(dx, dy) {
      if (!held) {
        if (Math.hypot(dx, dy) < EDGE_FRICTION_PX || !faces.length) return;
        held = faces.reduce((best, face) =>
          Math.abs(dx * face.x + dy * face.y) > Math.abs(dx * best.x + dy * best.y) ? face : best);
        heldCursor = arrowCursor(held);
      }
      const cells = cellsDragged(dx * held.x + dy * held.y, held.cellPx);
      const axis = REPEAT_AXES[held.axis];
      // Spans are counted from where the box stood when the drag began; `shift` is where it stands now.
      const next = repeatFor(draggedSpan(spanOf(repeat[axis]), held.side, cells), repeat[axis].mode);
      const last = written ?? { ...repeat[axis], shift: 0 };
      if (next.count === last.count && next.mode === last.mode && next.shift === last.shift) return;
      written = next;
      setRepeat(axis, { count: next.count, mode: next.mode }, next.shift - last.shift);
    },
    end() {},
    cursor: () => heldCursor,
  };
}
