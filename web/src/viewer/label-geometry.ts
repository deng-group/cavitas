/**
 * Plane geometry on the canvas, in CSS pixels with y down, shared by the label planner (`labels.ts`) and the live
 * callouts (`live-callouts.ts`): boxes, discs and capsules, whether they meet, and a coarse grid to find what stands
 * near a point.
 */

export type Point = [number, number];

export interface Disc {
  at: Point;
  radius: number;
}

export interface Segment {
  from: Point;
  to: Point;
  radius: number;
}

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * The leader from a label's box to its target: from the middle of the box's edge facing the target's centre, stood
 * `gap` off it, to `clear` off the rim of the target's disc nearest that point. `length` is the free stretch between
 * the box's facing point and that rim.
 */
export function leaderTo(box: Box, centre: Point, own: readonly Disc[], gap: number, clear: number): { line: [Point, Point]; length: number } {
  const heading = unit([(box.left + box.right) / 2 - centre[0], (box.top + box.bottom) / 2 - centre[1]]);
  const start = facingMidpoint(box, heading, gap);
  let target = own[0];
  let length = Infinity;
  for (const piece of own) {
    const reach = dist(start, piece.at) - piece.radius;
    if (reach < length) {
      length = reach;
      target = piece;
    }
  }
  const toward = unit([start[0] - target.at[0], start[1] - target.at[1]]);
  return { line: [start, [target.at[0] + toward[0] * (target.radius + clear), target.at[1] + toward[1] * (target.radius + clear)]], length };
}

/** The middle of the box's edge facing back along `heading`, stood `gap` off it. */
export function facingMidpoint(box: Box, heading: Point, gap: number): Point {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const middle: Point = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  if (Math.abs(heading[0]) * height >= Math.abs(heading[1]) * width) {
    return heading[0] > 0 ? [box.left - gap, middle[1]] : [box.right + gap, middle[1]];
  }
  return heading[1] > 0 ? [middle[0], box.top - gap] : [middle[0], box.bottom + gap];
}

export function boxSamples(box: Box): Point[] {
  const points: Point[] = [];
  for (let i = 0; i <= 6; i += 1) {
    for (let j = 0; j <= 2; j += 1) points.push([box.left + ((box.right - box.left) * i) / 6, box.top + ((box.bottom - box.top) * j) / 2]);
  }
  return points;
}

export function lineSamples([from, to]: [Point, Point]): Point[] {
  return Array.from({ length: 8 }, (_, step) => lerp(from, to, (step + 0.5) / 8));
}

export function boundsOf(discs: readonly Disc[]): Box {
  let box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { at, radius } of discs) box = unite(box, { left: at[0] - radius, top: at[1] - radius, right: at[0] + radius, bottom: at[1] + radius });
  return Number.isFinite(box.left) ? box : { left: 0, top: 0, right: 0, bottom: 0 };
}

export function boxAround(a: Point, b: Point): Box {
  return { left: Math.min(a[0], b[0]), top: Math.min(a[1], b[1]), right: Math.max(a[0], b[0]), bottom: Math.max(a[1], b[1]) };
}

export const inflate = (box: Box, by: number): Box => ({ left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });
export const unite = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
export const area = (box: Box): number => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
export const boxesMeet = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export function boxMeetsDisc(box: Box, { at, radius }: Disc): boolean {
  const x = Math.max(box.left, Math.min(at[0], box.right));
  const y = Math.max(box.top, Math.min(at[1], box.bottom));
  return Math.hypot(at[0] - x, at[1] - y) < radius;
}

export function boxMeetsSegment(box: Box, { from, to, radius }: Segment): boolean {
  const middle: Point = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  if (pointInBox(from, box) || pointInBox(to, box)) return true;
  const corners: Point[] = [[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]];
  for (let i = 0; i < 4; i += 1) {
    if (segmentDistance(from, to, corners[i], corners[(i + 1) % 4]) < radius) return true;
  }
  return pointSegment(middle, from, to) < radius;
}

export const pointInBox = (point: Point, box: Box): boolean => point[0] >= box.left && point[0] <= box.right && point[1] >= box.top && point[1] <= box.bottom;

export function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}

export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

export function pointSegment(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dy * t);
}

export function bucketed<T>(items: readonly T[], where: (item: T) => Point, cell: number): Map<string, T[]> {
  const grid = new Map<string, T[]>();
  for (const item of items) {
    const [x, y] = where(item);
    const key = `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const bucket = grid.get(key);
    if (bucket) bucket.push(item);
    else grid.set(key, [item]);
  }
  return grid;
}

export function near<T>(grid: Map<string, T[]>, [x, y]: Point, cell: number): T[] {
  const column = Math.floor(x / cell);
  const row = Math.floor(y / cell);
  const found: T[] = [];
  for (let dx = -2; dx <= 2; dx += 1) {
    for (let dy = -2; dy <= 2; dy += 1) for (const item of grid.get(`${column + dx},${row + dy}`) ?? []) found.push(item);
  }
  return found;
}

export function mean3(points: readonly [number, number, number][]): [number, number, number] {
  const sum = points.reduce((total, point) => [total[0] + point[0], total[1] + point[1], total[2] + point[2]], [0, 0, 0]);
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
}

export function largest(values: readonly number[]): number {
  let most = 0;
  for (const value of values) if (value > most) most = value;
  return most;
}

export const near3 = (a: readonly number[], b: readonly number[]): boolean => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-6;
export const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export function unit([x, y]: Point): Point {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}
