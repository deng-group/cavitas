import { saturated, type ArrowMark, type Ball, type Lens, type Rod } from "./arrows";
import { arrowReach } from "./arrow-paint";

/**
 * Where each text label of a picture stands beside its group of atoms.
 *
 * Nothing here draws; `label-paint.ts` does. Positions are CSS pixels on the
 * canvas, y down. A label is a box anchored by the edge that faces its group:
 * to the right of the group its left edge, vertically centred on the group's
 * centre; above it, its bottom edge, centred across. Sixteen directions round
 * the group's centre on screen; in each the box is pushed out until it clears
 * every atom and bond of the group by `margin`, which is the label *beside* its
 * group. A label that may take a leader also stands 1, 2, 4 and 6 em further
 * out, joined to the nearest atom of its group by a thin straight line.
 *
 * What a label may never do is a hard rule, so a layout that breaks one is
 * taken only when nothing else is left, and the label is reported crowded:
 * cover an arrow or another label, run its leader across another's, or leave
 * the canvas. Among the rest, the cost is what the label covers of other atoms
 * and bonds, how much the picture's crop grows for it (one sum for every mark,
 * so two marks in one margin pay for it once), its leader, and a side
 * preference worth at most 0.01: right, left, above, below, then the diagonals.
 * A group that also carries a motion arrow slightly prefers its label on the
 * arrow's tail side.
 *
 * Labels are first placed one by one, the most constrained first, and then
 * swept: each in turn is lifted and placed again against all the others, for
 * as long as some label finds a cheaper place, up to five times. So an early
 * label yields space a later one needs. After Christensen, Marks and Shieber
 * (ACM TOG 1995), whose discrete gradient descent this is.
 */

type Point = [number, number];

/** A run of label text in one style, as Python read it from the label's `$...$`. */
export interface LabelRun {
  text: string;
  italic: boolean;
  bold: boolean;
  /** Type size against the label's size: 1, 0.7 for a script, 0.49 for a script's script. */
  scale: number;
  /** Height of its baseline above the label's, in units of the label's size. */
  rise: number;
  /** Which line of the text it stands on, 0 first; absent on the first line. A `\n` in the text starts the next. */
  line?: number;
}

/** One `labels=` entry as Python resolved it. */
export interface LabelSpec {
  text: string;
  sites: number[];
  runs: LabelRun[];
  /** CSS colour, or null for the picture's ink. */
  color: string | null;
  /** Type size, CSS pixels. */
  size: number;
  /** Air between the group and the label, CSS pixels. */
  margin: number;
  /** Whether the label may leave its group for free space, joined to it by a line. */
  leader: boolean;
  /** The box's centre, [right, up] angstrom in the camera's plane from the group's centre, or null to choose. */
  at: [number, number] | null;
  /** Text moved off a cavity's centre (`cavity-text.ts`): the cavity it names; it takes the look of text on atoms and always a leader. */
  cavity?: { label: string; copy: boolean };
  /** Text beside a shape placed by hand (`placed-shapes.ts`): its place in `document.shapes`. */
  shape?: number;
  /** The border's colour round the glyphs: absent for the kind's own (the picture's ground; white on cavities), null for none. */
  halo?: string | null;
  /** How far the border reaches beyond the glyphs, CSS pixels; absent or null for the kind's own (0.08 em; 0.16 em on cavities and shapes). */
  haloWidth?: number | null;
}

/** The look of text on atoms and cavities: weight 600 inside a white border 0.16 em beyond the glyphs. */
export const PRINTED = { weight: 600, halo: 0.16, ground: "#ffffff" };

/** How far a label's halo reaches beyond its glyphs, in em: none when its border is turned off. */
export const haloOf = (spec: LabelSpec): number =>
  spec.halo === null ? 0 : spec.haloWidth ? spec.haloWidth / spec.size : spec.cavity || spec.shape !== undefined ? PRINTED.halo : LABEL_HALO;

/** A label's text measured, in CSS pixels. */
export interface Measured {
  width: number;
  height: number;
  /** From the box's top to the middle of its main text, where a side label is centred on its group. */
  middle: number;
}

export interface LabelMark {
  text: string;
  sites: number[];
  spec: LabelSpec;
  color: string | null;
  /** The text's box, halo excluded, CSS pixels. */
  box: { left: number; top: number; width: number; height: number };
  /** From the box's top to the text's baseline. */
  baseline: number;
  /** From the box to the group, or null when the label touches it. */
  leader: [Point, Point] | null;
  place: "beside" | "away" | "at";
  /** Whether it had to break a hard rule: over an arrow or label, a crossed leader, or past the canvas. */
  crowded: boolean;
}

export interface Unlabelled {
  text: string;
  reason: string;
}

export interface LabelInput {
  specs: readonly LabelSpec[];
  /** The drawn copy of a label's atoms that stands together, in camera space; empty when none is drawn. */
  group(spec: LabelSpec): Ball[];
  balls: readonly Ball[];
  rods: readonly Rod[];
  lens: Lens;
  /** The motion marks already placed, which labels keep clear of. */
  marks: readonly ArrowMark[];
  /** Boxes already inked, CSS pixels, which labels and leaders keep clear of as of another label. */
  taken?: readonly { left: number; top: number; width: number; height: number }[];
  measure(spec: LabelSpec): Measured & { baseline: number };
}

const DIRECTIONS = 16;
/** Leader candidates stand this many em beyond the label's place beside its group. */
const FURTHER = [1, 2, 4, 6];
/** A gap wider than this, in CSS pixels, is spanned by a leader. */
const LEADER_GAP = 8;
/** Clearance kept from other marks beyond a label's halo, CSS pixels. */
const CLEAR = 2;
/** The halo's outward reach, in em. */
export const LABEL_HALO = 0.08;
const SWEEPS = 5;
const HARD = 10;

interface Disc {
  at: Point;
  radius: number;
}

interface Segment {
  from: Point;
  to: Point;
  radius: number;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Option {
  box: Box;
  leader: [Point, Point] | null;
  place: LabelMark["place"];
  /** Unit direction from the group's centre on screen, y down; null for `at`. */
  heading: Point | null;
  /** Fixed costs: side preference, the leader, an ambiguous place without one. */
  base: number;
}

interface Prepared {
  spec: LabelSpec;
  /** The group's drawn atoms and the bonds between them, which it never covers and which never count against it. */
  balls: Set<Ball>;
  rods: Set<Rod>;
  own: Disc[];
  measured: Measured & { baseline: number };
  options: Option[];
  /** Screen directions of the motion arrows drawn on its atoms. */
  motions: Point[];
}

/** Every label one picture draws, and every label left out with why. */
export function planLabels(input: LabelInput): { labels: LabelMark[]; omitted: Unlabelled[] } {
  const { lens } = input;
  const disc = (ball: Ball): Disc => ({ at: lens.screen(ball.at), radius: ball.radius / lens.perPixel(ball.at) });
  const allDiscs = input.balls.filter((ball) => ball.radius > 0).map((ball) => ({ ball, ...disc(ball) }));
  const sticks = input.rods.map((rod) => ({ rod, from: lens.screen(rod.from), to: lens.screen(rod.to), radius: rod.radius / lens.perPixel(rod.from) }));
  const structure = boundsOf(allDiscs);
  // Two cells either way reach every disc and stick that can cover a point.
  const cell = Math.max(12, largest(allDiscs.map((one) => one.radius)), largest(sticks.map((one) => dist(one.from, one.to) / 2 + one.radius)));
  const grid = bucketed(allDiscs, (one) => one.at, cell);
  const stickGrid = bucketed(sticks, (one) => lerp(one.from, one.to, 0.5), cell);

  const omitted: Unlabelled[] = [];
  const prepared: Prepared[] = [];
  for (const spec of input.specs) {
    const balls = input.group(spec);
    if (!balls.length) {
      omitted.push({ text: spec.text, reason: "none of its atoms is drawn in front of the camera" });
      continue;
    }
    const own = balls.map(disc);
    const bonds = sticks.filter(({ rod }) => balls.some((ball) => near3(ball.at, rod.from)) && balls.some((ball) => near3(ball.at, rod.to)));
    const measured = input.measure(spec);
    const sites = new Set(spec.sites);
    const centre3 = mean3(balls.map((ball) => ball.at));
    prepared.push({
      spec,
      balls: new Set(balls),
      rods: new Set(bonds.map(({ rod }) => rod)),
      own,
      measured,
      options: options(spec, measured, own, bonds, centre3, lens),
      motions: input.marks
        .filter((mark) => mark.kind === "arrow" && mark.sites.some((site) => sites.has(site)))
        .map((mark) => unit([mark.head[0] - mark.tail[0], mark.head[1] - mark.tail[1]])),
    });
  }

  const arrowShapes = shapesOf(input.marks);
  const markBounds = arrowShapes.map((shape) => inflate(boxAround(shape.from, shape.to), shape.radius));
  const taken = (input.taken ?? []).map((box) => inflate({ left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height }, CLEAR));

  /** What choosing `option` for label `index` costs, with `chosen` standing for the others. */
  const cost = (index: number, option: Option, chosen: (Option | null)[]): { total: number; crowded: boolean } => {
    const one = prepared[index];
    const pad = haloOf(one.spec) * one.spec.size + CLEAR;
    const body = inflate(option.box, pad);
    let hard = 0;
    if (body.left < 0 || body.top < 0 || body.right > lens.width || body.bottom > lens.height) hard += 1;
    if (arrowShapes.some((shape) => boxMeetsSegment(body, shape))) hard += 1;
    const leaderShape = option.leader && { from: option.leader[0], to: option.leader[1], radius: 0.5 };
    chosen.forEach((other, at) => {
      if (!other || at === index) return;
      const otherPad = haloOf(prepared[at].spec) * prepared[at].spec.size + CLEAR;
      if (boxesMeet(body, inflate(other.box, otherPad))) hard += 1;
      if (leaderShape && boxMeetsSegment(inflate(other.box, otherPad), leaderShape)) hard += 1;
      if (other.leader && boxMeetsSegment(body, { from: other.leader[0], to: other.leader[1], radius: 0.5 })) hard += 1;
      if (leaderShape && other.leader && segmentsCross(leaderShape.from, leaderShape.to, other.leader[0], other.leader[1])) hard += 1;
    });
    if (leaderShape && arrowShapes.some((shape) => segmentDistance(shape.from, shape.to, leaderShape.from, leaderShape.to) < shape.radius)) hard += 1;
    for (const box of taken) {
      if (boxesMeet(body, box)) hard += 1;
      if (leaderShape && boxMeetsSegment(box, leaderShape)) hard += 1;
    }

    const covered = (point: Point) =>
      near(grid, point, cell).some((piece) => !one.balls.has(piece.ball) && dist(point, piece.at) < piece.radius) ||
      near(stickGrid, point, cell).some((stick) => !one.rods.has(stick.rod) && pointSegment(point, stick.from, stick.to) < stick.radius);
    const samples = boxSamples(option.box);
    const coverage = samples.filter(covered).length / samples.length;
    const crossing = option.leader ? lineSamples(option.leader).filter(covered).length / 8 : 0;

    const grown = [structure, ...markBounds, ...chosen.flatMap((other, at) => (other && at !== index ? [other.box] : []))].reduce(unite);
    const growth = saturated(area(unite(grown, body)) - area(grown), area(structure));
    const heading = option.heading;
    const headSide = heading ? one.motions.reduce((worst, motion) => Math.max(worst, motion[0] * heading[0] + motion[1] * heading[1]), 0) : 0;
    return {
      total: HARD * hard + coverage + 0.25 * crossing + 0.3 * growth + option.base + 0.02 * headSide,
      crowded: hard > 0,
    };
  };

  const chosen: (Option | null)[] = prepared.map(() => null);
  const best = (index: number): Option => {
    let pick = prepared[index].options[0];
    let lowest = Infinity;
    for (const option of prepared[index].options) {
      const { total } = cost(index, option, chosen);
      if (total < lowest - 1e-9) {
        lowest = total;
        pick = option;
      }
    }
    return pick;
  };
  const freedom = prepared.map((_, index) => prepared[index].options.filter((option) => !cost(index, option, chosen).crowded).length);
  const order = prepared.map((_, index) => index).sort((a, b) => freedom[a] - freedom[b] || a - b);
  for (const index of order) chosen[index] = best(index);
  for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
    let moved = false;
    for (const index of order) {
      const now = cost(index, chosen[index]!, chosen).total;
      const pick = best(index);
      if (pick !== chosen[index] && cost(index, pick, chosen).total < now - 1e-9) {
        chosen[index] = pick;
        moved = true;
      }
    }
    if (!moved) break;
  }

  const labels = prepared.map((one, index) => {
    const option = chosen[index]!;
    return {
      text: one.spec.text,
      sites: one.spec.sites,
      spec: one.spec,
      color: one.spec.color,
      box: { left: option.box.left, top: option.box.top, width: option.box.right - option.box.left, height: option.box.bottom - option.box.top },
      baseline: one.measured.baseline,
      leader: option.leader,
      place: option.place,
      crowded: cost(index, option, chosen).crowded,
    };
  });
  return { labels, omitted };
}

/** Every place a label may stand: beside its group in sixteen directions, further out with a leader, or where `at` says. */
function options(spec: LabelSpec, measured: Measured, own: Disc[], ownSticks: readonly Segment[], centre3: [number, number, number], lens: Lens): Option[] {
  const halo = haloOf(spec) * spec.size;
  const { width, height } = measured;
  const extent = boundsOf(own);
  const centre: Point = [(extent.left + extent.right) / 2, (extent.top + extent.bottom) / 2];
  const boxAt = (middle: Point): Box => ({ left: middle[0] - width / 2, top: middle[1] - height / 2, right: middle[0] + width / 2, bottom: middle[1] + height / 2 });
  const leaderFor = (box: Box, force: boolean): [Point, Point] | null => {
    const heading = unit([(box.left + box.right) / 2 - centre[0], (box.top + box.bottom) / 2 - centre[1]]);
    const start = facingMidpoint(box, heading, halo + CLEAR);
    let target = own[0];
    let gap = Infinity;
    for (const piece of own) {
      const reach = dist(start, piece.at) - piece.radius;
      if (reach < gap) {
        gap = reach;
        target = piece;
      }
    }
    if (!force && gap <= LEADER_GAP + halo + CLEAR) return null;
    const toward = unit([start[0] - target.at[0], start[1] - target.at[1]]);
    return [start, [target.at[0] + toward[0] * (target.radius + CLEAR), target.at[1] + toward[1] * (target.radius + CLEAR)]];
  };

  if (spec.at) {
    const middle = lens.screen([centre3[0] + spec.at[0], centre3[1] + spec.at[1], centre3[2]]);
    const box = boxAt(middle);
    return [{ box, leader: spec.leader ? leaderFor(box, false) : null, place: "at", heading: null, base: 0 }];
  }

  // A side label is centred on its main text, not on a box that a superscript has made taller.
  const shift = height / 2 - measured.middle;
  const clearOfGroup = (box: Box) => {
    const body = inflate(box, halo + spec.margin);
    return !own.some((piece) => boxMeetsDisc(body, piece)) && !ownSticks.some((stick) => boxMeetsSegment(body, stick));
  };
  const found: Option[] = [];
  for (let k = 0; k < DIRECTIONS; k += 1) {
    const angle = (2 * Math.PI * k) / DIRECTIONS;
    const heading: Point = [Math.cos(angle), -Math.sin(angle)];
    const side = Math.abs(heading[0]) * height >= Math.abs(heading[1]) * width;
    const exit = Math.min(Math.abs(heading[0]) > 1e-9 ? width / 2 / Math.abs(heading[0]) : Infinity, Math.abs(heading[1]) > 1e-9 ? height / 2 / Math.abs(heading[1]) : Infinity);
    const placeAt = (out: number): Box => {
      const middle: Point = [centre[0] + heading[0] * (out + exit), centre[1] + heading[1] * (out + exit) + (side ? shift : 0)];
      return boxAt(middle);
    };
    let low = 0;
    let high = 2;
    while (!clearOfGroup(placeAt(high)) && high < 4096) {
      low = high;
      high *= 2;
    }
    for (let step = 0; step < 12; step += 1) {
      const middle = (low + high) / 2;
      if (clearOfGroup(placeAt(middle))) high = middle;
      else low = middle;
    }
    const preference = k === 0 ? 0 : k === DIRECTIONS / 2 ? 0.0025 : k === DIRECTIONS / 4 ? 0.005 : k === (3 * DIRECTIONS) / 4 ? 0.0075 : 0.01;
    const beside = placeAt(high);
    if (!spec.cavity) found.push({ box: beside, leader: null, place: "beside", heading, base: preference });
    if (!spec.leader) continue;
    for (const em of FURTHER) {
      const box = placeAt(high + em * spec.size);
      const leader = leaderFor(box, true);
      const length = leader ? dist(leader[0], leader[1]) : 0;
      found.push({ box, leader, place: "away", heading, base: preference + 0.15 + (0.02 * length) / spec.size });
    }
  }
  return found;
}

/** The middle of the box's edge facing back along `heading`, stood `gap` off it. */
function facingMidpoint(box: Box, heading: Point, gap: number): Point {
  const width = box.right - box.left;
  const height = box.bottom - box.top;
  const middle: Point = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  if (Math.abs(heading[0]) * height >= Math.abs(heading[1]) * width) {
    return heading[0] > 0 ? [box.left - gap, middle[1]] : [box.right + gap, middle[1]];
  }
  return heading[1] > 0 ? [middle[0], box.top - gap] : [middle[0], box.bottom + gap];
}

function boxSamples(box: Box): Point[] {
  const points: Point[] = [];
  for (let i = 0; i <= 6; i += 1) {
    for (let j = 0; j <= 2; j += 1) points.push([box.left + ((box.right - box.left) * i) / 6, box.top + ((box.bottom - box.top) * j) / 2]);
  }
  return points;
}

function lineSamples([from, to]: [Point, Point]): Point[] {
  return Array.from({ length: 8 }, (_, step) => lerp(from, to, (step + 0.5) / 8));
}

function boundsOf(discs: readonly Disc[]): Box {
  let box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { at, radius } of discs) box = unite(box, { left: at[0] - radius, top: at[1] - radius, right: at[0] + radius, bottom: at[1] + radius });
  return Number.isFinite(box.left) ? box : { left: 0, top: 0, right: 0, bottom: 0 };
}

function boxAround(a: Point, b: Point): Box {
  return { left: Math.min(a[0], b[0]), top: Math.min(a[1], b[1]), right: Math.max(a[0], b[0]), bottom: Math.max(a[1], b[1]) };
}

const inflate = (box: Box, by: number): Box => ({ left: box.left - by, top: box.top - by, right: box.right + by, bottom: box.bottom + by });
const unite = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
const area = (box: Box): number => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);
const boxesMeet = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function boxMeetsDisc(box: Box, { at, radius }: Disc): boolean {
  const x = Math.max(box.left, Math.min(at[0], box.right));
  const y = Math.max(box.top, Math.min(at[1], box.bottom));
  return Math.hypot(at[0] - x, at[1] - y) < radius;
}

/** Whether a capsule (a segment thickened by `radius`) meets a box. */
/** What each motion mark covers on screen: an arrow its shaft and head, a dot or cross its ring. */
function shapesOf(marks: readonly ArrowMark[]): Segment[] {
  return marks.map((mark) =>
    mark.kind === "arrow"
      ? { from: mark.tail, to: mark.head, radius: arrowReach(mark.spec.size) }
      : { from: mark.tail, to: mark.tail, radius: mark.ring + arrowReach(mark.spec.size) * 0.6 },
  );
}

/** Whether a box on screen, CSS pixels, meets the painted shape of any of those marks. */
export function meetsMarks(box: Box, marks: readonly ArrowMark[]): boolean {
  return shapesOf(marks).some((shape) => boxMeetsSegment(box, shape));
}

function boxMeetsSegment(box: Box, { from, to, radius }: Segment): boolean {
  const middle: Point = [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  if (pointInBox(from, box) || pointInBox(to, box)) return true;
  const corners: Point[] = [[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]];
  for (let i = 0; i < 4; i += 1) {
    if (segmentDistance(from, to, corners[i], corners[(i + 1) % 4]) < radius) return true;
  }
  return pointSegment(middle, from, to) < radius;
}

const pointInBox = (point: Point, box: Box): boolean => point[0] >= box.left && point[0] <= box.right && point[1] >= box.top && point[1] <= box.bottom;

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0;
}

function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsCross(a, b, c, d)) return 0;
  return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

function pointSegment(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dy * t);
}

function bucketed<T>(items: readonly T[], where: (item: T) => Point, cell: number): Map<string, T[]> {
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

function near<T>(grid: Map<string, T[]>, [x, y]: Point, cell: number): T[] {
  const column = Math.floor(x / cell);
  const row = Math.floor(y / cell);
  const found: T[] = [];
  for (let dx = -2; dx <= 2; dx += 1) {
    for (let dy = -2; dy <= 2; dy += 1) for (const item of grid.get(`${column + dx},${row + dy}`) ?? []) found.push(item);
  }
  return found;
}

function mean3(points: readonly [number, number, number][]): [number, number, number] {
  const sum = points.reduce((total, point) => [total[0] + point[0], total[1] + point[1], total[2] + point[2]], [0, 0, 0]);
  return [sum[0] / points.length, sum[1] / points.length, sum[2] / points.length];
}

function largest(values: readonly number[]): number {
  let most = 0;
  for (const value of values) if (value > most) most = value;
  return most;
}

const near3 = (a: readonly number[], b: readonly number[]): boolean => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) < 1e-6;
const dist = (a: Point, b: Point): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
function unit([x, y]: Point): Point {
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
}
