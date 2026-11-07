import type { Vec3 } from "../types";
import { arrowEnvelope } from "./arrow-paint";

/**
 * Where each motion mark of a picture goes, and what it is.
 *
 * A mark says which way one atom is moving at the frame on screen: along the
 * band's tangent there, the displacement from the frame before to the frame
 * after. Nothing here draws; `arrow-paint.ts` does, from the marks this plans.
 * Everything is in the camera's own space -- x right, y up, z towards the
 * viewer, in angstrom -- and in CSS pixels on the canvas.
 *
 * Two kinds of mark, by how far the motion leaves the page:
 * - an arrow, foreshortened as the camera sees it, wider at whichever end is
 *   nearer the viewer;
 * - past `HEAD_ON` degrees out of the page, the physicist's symbol for a vector
 *   seen end-on: a dot (towards the viewer) or a cross (away).
 *
 * A symbol is drawn on its atom, inside the atom's part edge when it has one;
 * a spec that gives `ring` or `tail` draws it with a ring of its own instead,
 * that size, at that place. An arrow's direction is the data and never
 * moves; only where it stands does. It may start at the atom's rim ahead, at
 * the rim 45 degrees to either side, or run beside the atom on either side.
 * Each candidate is scored by the drawn atoms and sticks it would cover, at any
 * depth, the marks already placed it would crowd, and how far it leaves the
 * canvas, and the cheapest wins. What touches the atom on screen -- a
 * neighbour behind it, its own bonds -- is not counted: an arrow leaving the
 * atom's own outline clutters nothing. So an arrow goes wherever the picture is emptiest
 * next to its atom, whichever way the atom moves.
 *
 * With `overlap: false` a mark is also kept off what stands in front of its
 * own depth: a hidden stretch is drawn hollow, the way a border drawn through
 * shows a part behind other atoms, and an atom buried with no such border gets
 * no mark.
 */

export type ArrowStyle = "solid" | "line" | "dart";
export type ArrowPlace = "auto" | "ahead" | "beside";
type Placed = "ahead" | "diagonal" | "beside" | "at" | "on";

/** One `arrows=` entry as Python resolved it. */
export interface ArrowSpec {
  /** Site indices, or "auto": every site moving at least half as far as the fastest. */
  sites: number[] | "auto";
  style: ArrowStyle;
  /** CSS colour, or null for the part's edge colour, else the picture's ink. */
  color: string | null;
  /** A multiplier on every stroke, head and symbol. */
  size: number;
  /** Arrow length in angstrom, before foreshortening. */
  length: number;
  /** Air between an atom and its mark, in CSS pixels. */
  margin: number;
  /** "forward" points where the atom goes next; "backward" where it came from. */
  orientation: "forward" | "backward";
  place: ArrowPlace;
  /** Drawn over atoms where nothing clearer is free (true), or kept off atoms in front, hidden stretches hollow (false). */
  overlap: boolean;
  /** Pixels within which two alike marks are drawn once; 0 draws every one. */
  merge: number;
  /** A world-frame direction drawn instead of the frames' tangent, or null for the tangent. */
  direction: Vec3 | null;
  /** False draws an in-page arrow flat: its screen direction at full length, no taper. The elevation still picks dot or cross. */
  foreshorten: boolean;
  /** The tail, angstrom from the atom's centre in the camera's plane ([right, up]), or null for the planner's choice. */
  tail: [number, number] | null;
  /** A dot or cross's own ring, radius in CSS pixels, or null for its atom's size; given, or a tail, the symbol draws its own ring. */
  ring: number | null;
}

/** A sphere as drawn, in camera space. */
export interface Ball {
  site: number;
  at: Vec3;
  radius: number;
  /** Drawn faint enough to be seen through, so it hides nothing behind it. */
  faint?: boolean;
}

/** A bond's stick as drawn, in camera space. */
export interface Rod {
  sites: [number, number];
  from: Vec3;
  to: Vec3;
  radius: number;
}

/** How the camera maps camera space onto the canvas. */
export interface Lens {
  /** Canvas position of a camera-space point, in CSS pixels. */
  screen(point: Vec3): [number, number];
  /** Angstrom per CSS pixel at the depth of a camera-space point. */
  perPixel(point: Vec3): number;
  width: number;
  height: number;
}

type Point = [number, number];

export interface ArrowMark {
  site: number;
  /** Every site this mark stands for: the site it is drawn on first, then any merged into it. */
  sites: number[];
  kind: "arrow" | "toward" | "away";
  spec: ArrowSpec;
  color: string | null;
  /** Arrow ends, or the symbol's centre twice, in CSS pixels. */
  tail: Point;
  head: Point;
  /** Width multipliers at the tail and the head: the depth cue. */
  taper: [number, number];
  /** Radius of an end-on symbol, in CSS pixels. */
  ring: number;
  /** Whether the atom's part edge serves as the symbol's ring; false when the symbol draws its own. */
  bordered: boolean;
  place: Placed;
  /** Stretches of the arrow, as fractions from tail to head, behind atoms in front. */
  hidden: [number, number][];
  /** Share of the atom itself behind atoms in front. */
  buried: number;
  /** Degrees out of the page, positive towards the viewer. */
  elevation: number;
}

export interface Omitted {
  site: number;
  reason: string;
}

export interface ArrowInput {
  specs: readonly ArrowSpec[];
  /** Camera-space tangent per site, unscaled, or null where the frames cannot say. */
  tangent(site: number): Vec3 | null;
  /** A world-frame direction turned into camera space, as the tangent is. */
  direct(direction: Vec3): Vec3;
  /** How many sites the frames hold, which "auto" judges. */
  sites: number;
  /** The mark's own drawn copy of each site, in camera space. */
  home: ReadonlyMap<number, Ball>;
  /** Every sphere drawn, in camera space, for what a mark covers and, unless faint, what hides it. */
  balls: readonly Ball[];
  /** Every stick drawn, in camera space, for what a mark covers. */
  rods: readonly Rod[];
  lens: Lens;
  /** Each site's part edge, when it has one. */
  edge(site: number): { color: string; through: boolean } | null;
}

/** An atom moving at least this share as far as the fastest is one "auto" marks. */
const SHARE = 0.5;
/** Degrees out of the page past which the end-on symbol replaces the arrow. */
const HEAD_ON = 60;
const BURIED = 0.9;
const SAMPLES = 24;
const PREFERENCE: Record<Exclude<Placed, "on">, number> = { ahead: 0, diagonal: 0.1, beside: 0.2, at: 0 };
/** How far apart two merged arrows may point on screen, and tilt out of it, in degrees. */
const MERGE_TURN = 20;
const MERGE_TILT = 30;
/** What growing the picture's crop by the structure's own area costs: the same rate a label pays. */
const CROP = 0.3;

interface Candidate {
  ball: Ball;
  /** Unit camera-space direction; the sum of its members' once merged. */
  direction: Vec3;
  /** Whether its members are end-on, a dot or cross: settled before merging, which may tilt the sum across `HEAD_ON`. */
  endOn: boolean;
  buried: number;
  edgeColor: string | null;
  sites: number[];
}

interface Scene {
  lens: Lens;
  hides: Occluder;
  covers: Coverage;
  earlier: readonly ArrowMark[];
  /** The drawn structure's box on screen, and that box grown by every mark placed so far: what a crop keeps. */
  structure: Box;
  kept: Box;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Every mark one picture draws, and every atom left out with why. */
export function planArrows(input: ArrowInput): { marks: ArrowMark[]; omitted: Omitted[] } {
  const hides = occluder(input.balls);
  const covers = coverage(input.balls, input.rods, input.lens);
  const structure = covers.bounds;
  let kept = structure;
  const marks: ArrowMark[] = [];
  const omitted: Omitted[] = [];
  const taken = new Set<number>();
  for (const spec of input.specs) {
    const candidates: Candidate[] = [];
    for (const { site, motion } of chosen(spec, input)) {
      if (taken.has(site)) continue;
      taken.add(site);
      const ball = input.home.get(site);
      if (!ball) {
        omitted.push({ site, reason: "not drawn in the central cell in front of the camera" });
        continue;
      }
      const edge = input.edge(site);
      const buried = buriedShare(ball, hides);
      if (!spec.overlap && buried >= BURIED && !edge?.through) {
        omitted.push({ site, reason: `hidden behind atoms in front (${Math.round(buried * 100)}%); give it a part with edge_through` });
        continue;
      }
      const direction = normalised(scale(motion, spec.orientation === "backward" ? -1 : 1));
      candidates.push({ ball, direction, endOn: Math.abs(degrees(direction)) >= HEAD_ON, buried, edgeColor: edge?.color ?? null, sites: [site] });
    }
    for (const candidate of merged(candidates, spec, input.lens)) {
      const scene = { lens: input.lens, hides, covers, earlier: marks, structure, kept };
      const mark = { ...placed(spec, { ...candidate, direction: normalised(candidate.direction) }, scene), sites: candidate.sites };
      marks.push(mark);
      kept = unite(kept, markBox(mark));
    }
  }
  return { marks, omitted };
}

/**
 * Marks close and alike on screen, drawn once.
 *
 * After Telea and van Wijk's simplification of an arrow plot (Vis 1999): two
 * neighbouring vectors merge when they point alike and stand close, and the
 * merged arrow takes their mean direction. Two departures, because atoms are
 * discrete where their field is continuous. Closeness is plain distance on
 * screen, not their ellipse twice as long along the arrow: at 7 px per angstrom
 * (the exp53 band figures) a 12 px ellipse reaches 3.4 angstrom down the arrow,
 * merging atoms a reader sees as separate. And the mark stays on a real atom,
 * the one most in view (the nearest among equals), since an arrow between two
 * atoms belongs to neither and one on a buried atom points from nothing. Each
 * mark is compared with the one it would join, never with the last atom
 * joined, so merges cannot chain along a row.
 */
function merged(candidates: readonly Candidate[], spec: ArrowSpec, lens: Lens): Candidate[] {
  const seenFirst = [...candidates].sort((a, b) => a.buried - b.buried || b.ball.at[2] - a.ball.at[2]);
  if (!(spec.merge > 0)) return seenFirst;
  const kept: Candidate[] = [];
  for (const one of seenFirst) {
    const twin = kept.find((other) => alike(other, one, spec, lens));
    if (!twin) {
      kept.push({ ...one, sites: [...one.sites] });
      continue;
    }
    twin.sites.push(...one.sites);
    twin.direction = add(twin.direction, one.direction);
  }
  return kept;
}

function alike(kept: Candidate, one: Candidate, spec: ArrowSpec, lens: Lens): boolean {
  const [x0, y0] = lens.screen(kept.ball.at);
  const [x1, y1] = lens.screen(one.ball.at);
  const first = normalised(kept.direction);
  const kind = (candidate: Candidate, direction: Vec3) => (candidate.endOn ? Math.sign(direction[2]) : 0);
  if (kind(kept, first) !== kind(one, one.direction)) return false;
  if (Math.hypot(x1 - x0, y1 - y0) >= spec.merge) return false;
  if (kept.endOn) return true;
  if (Math.abs(degrees(first) - degrees(one.direction)) > MERGE_TILT) return false;
  const [ux, uy] = onScreen(first);
  const [vx, vy] = onScreen(one.direction);
  return ux * vx + uy * vy >= Math.cos((MERGE_TURN * Math.PI) / 180);
}

function chosen(spec: ArrowSpec, input: ArrowInput): { site: number; motion: Vec3 }[] {
  if (spec.sites !== "auto") {
    return spec.sites.flatMap((site) => {
      const motion = spec.direction ? input.direct(spec.direction) : input.tangent(site);
      return motion && norm(motion) > 0 ? [{ site, motion }] : [];
    });
  }
  const moving: { site: number; motion: Vec3; reach: number }[] = [];
  for (let site = 0; site < input.sites; site += 1) {
    const motion = input.tangent(site);
    if (motion) moving.push({ site, motion, reach: norm(motion) });
  }
  const fastest = largest(moving.map(({ reach }) => reach));
  return moving
    .filter(({ reach }) => reach > 0 && reach >= SHARE * fastest)
    .sort((a, b) => b.reach - a.reach);
}

function placed(spec: ArrowSpec, { ball, direction, endOn, buried, edgeColor }: Candidate, scene: Scene): Omit<ArrowMark, "sites"> {
  const elevation = degrees(direction);
  const atom = ball.radius / scene.lens.perPixel(ball.at);
  const base = { site: ball.site, spec, color: spec.color ?? edgeColor, buried, elevation, bordered: edgeColor !== null };
  if (endOn) {
    const own = (spec.ring ?? spec.tail ?? null) !== null;
    const at = spec.tail ? add(ball.at, [spec.tail[0], spec.tail[1], 0]) : ball.at;
    const hidden = spec.tail ? scene.hides(at, ball.site) : buried >= 0.5;
    const symbol = scene.lens.screen(at);
    return {
      ...base,
      kind: elevation > 0 ? "toward" : "away",
      tail: symbol,
      head: symbol,
      taper: [1, 1],
      ring: spec.ring ?? atom + spec.margin,
      bordered: own ? false : base.bordered,
      place: spec.tail ? "at" : "on",
      hidden: !spec.overlap && hidden ? [[0, 1]] : [],
    };
  }
  const asSeen = spec.foreshorten !== false;
  const tilt = asSeen ? Math.sin((elevation * Math.PI) / 180) : 0;
  const taper: [number, number] = [1 - 0.35 * tilt, 1 + 0.35 * tilt];
  const drawn = asSeen ? direction : normalised([direction[0], direction[1], 0]);
  let best: Omit<ArrowMark, "sites"> | null = null;
  let bestScore = Infinity;
  for (const { place, from, to } of layouts(spec, ball, drawn, scene.lens)) {
    const hidden = spec.overlap ? [] : hiddenSpans(from, to, ball.site, scene.hides);
    const tail = scene.lens.screen(from);
    const head = scene.lens.screen(to);
    const samples = envelope(tail, head, spec);
    const score =
      PREFERENCE[place] +
      spans(hidden) +
      scene.covers.segment(samples, ball, spec) +
      2 * crowding(tail, head, scene.earlier) +
      3 * outside(samples, scene.lens) +
      CROP * growth(scene, samples);
    if (score < bestScore) {
      bestScore = score;
      best = { ...base, kind: "arrow", tail, head, taper, ring: 0, place, hidden };
    }
  }
  return best!;
}

/** Each candidate arrow, as camera-space ends: the arrow's own 3D chord. */
function layouts(spec: ArrowSpec, ball: Ball, direction: Vec3, lens: Lens): { place: Exclude<Placed, "on">; from: Vec3; to: Vec3 }[] {
  const perPixel = lens.perPixel(ball.at);
  const flat = Math.hypot(direction[0], direction[1]);
  const forward: Vec3 = [direction[0] / flat, direction[1] / flat, 0];
  const across: Vec3 = [-forward[1], forward[0], 0];
  const clear = ball.radius + spec.margin * perPixel;
  const along = scale(direction, spec.length);
  const fromRim = (place: Exclude<Placed, "on">, turn: number) => {
    const from = add(ball.at, scale(add(scale(forward, Math.cos(turn)), scale(across, Math.sin(turn))), clear));
    return { place, from, to: add(from, along) };
  };
  const besideAt = (side: number) => {
    const middle = add(ball.at, scale(across, side * (clear + 3 * spec.size * perPixel)));
    return { place: "beside" as const, from: add(middle, scale(along, -0.5)), to: add(middle, scale(along, 0.5)) };
  };
  if (spec.tail) {
    const from = add(ball.at, [spec.tail[0], spec.tail[1], 0]);
    return [{ place: "at", from, to: add(from, along) }];
  }
  const ahead = [fromRim("ahead", 0)];
  const beside = [besideAt(1), besideAt(-1)];
  if (spec.place === "ahead") return ahead;
  if (spec.place === "beside") return beside;
  return [...ahead, fromRim("diagonal", Math.PI / 4), fromRim("diagonal", -Math.PI / 4), ...beside];
}

export type Occluder = (point: Vec3, except: number) => boolean;

/** Whether anything drawn stands in front of a camera-space point. */
export function occluder(balls: readonly Ball[]): Occluder {
  const solid = balls.filter((ball) => !ball.faint);
  const cell = Math.max(0.5, 2 * largest(solid.map((ball) => ball.radius)));
  const grid = bucketed(solid, (ball) => [ball.at[0], ball.at[1]], cell);
  return (point, except) =>
    near(grid, point[0], point[1], cell).some((ball) => {
      if (ball.site === except) return false;
      const across = (point[0] - ball.at[0]) ** 2 + (point[1] - ball.at[1]) ** 2;
      return across < ball.radius ** 2 && ball.at[2] + Math.sqrt(ball.radius ** 2 - across) > point[2] + 1e-3;
    });
}

interface Coverage {
  /**
   * Share of a mark's samples on screen lying over drawn atoms and sticks. What touches `own` -- a neighbour
   * overlapping its disc, its own bonds -- is left out only where the mark leaves the atom.
   */
  segment(samples: readonly Point[], own: Ball, spec: ArrowSpec): number;
  /** Every drawn disc's box together: the structure as a crop sees it. */
  bounds: Box;
}

/** What an arrow would cover on screen, at any depth. */
function coverage(balls: readonly Ball[], rods: readonly Rod[], lens: Lens): Coverage {
  const disc = (ball: Ball) => ({ site: ball.site, at: lens.screen(ball.at), radius: ball.radius / lens.perPixel(ball.at) });
  const discs = balls.filter((ball) => ball.radius > 0).map(disc);
  const sticks = rods.map((rod) => ({ sites: rod.sites, from: lens.screen(rod.from), to: lens.screen(rod.to), radius: rod.radius / lens.perPixel(rod.from) }));
  const cell = Math.max(4, 2 * largest(discs.map((one) => one.radius)));
  const grid = bucketed(discs, (one) => one.at, cell);
  let bounds: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const { at, radius } of discs) bounds = unite(bounds, { left: at[0] - radius, top: at[1] - radius, right: at[0] + radius, bottom: at[1] + radius });
  if (!Number.isFinite(bounds.left)) bounds = { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    bounds,
    segment: (samples, own, spec) => {
      const self = disc(own);
      const leaving = self.radius + spec.margin + 2 * arrowEnvelope(spec.size).barb;
      const leavesOwn = (point: Point) => Math.hypot(point[0] - self.at[0], point[1] - self.at[1]) < leaving;
      const touching = (other: { at: Point; radius: number }) =>
        Math.hypot(other.at[0] - self.at[0], other.at[1] - self.at[1]) < other.radius + self.radius;
      const reach = Math.max(...samples.map((point) => Math.hypot(point[0] - self.at[0], point[1] - self.at[1])));
      const nearSticks = sticks.filter((stick) => segmentDistance(self.at, stick.from, stick.to) < reach + stick.radius);
      const over = (point: Point) => {
        const [x, y] = point;
        const departing = leavesOwn(point);
        return (
          near(grid, x, y, cell).some((one) => one.site !== own.site && !(departing && touching(one)) && (x - one.at[0]) ** 2 + (y - one.at[1]) ** 2 < one.radius ** 2) ||
          nearSticks.some((stick) => !(departing && stick.sites.includes(own.site)) && segmentDistance(point, stick.from, stick.to) < stick.radius)
        );
      };
      return samples.filter(over).length / samples.length;
    },
  };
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

function near<T>(grid: Map<string, T[]>, x: number, y: number, cell: number): T[] {
  const column = Math.floor(x / cell);
  const row = Math.floor(y / cell);
  const found: T[] = [];
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) for (const item of grid.get(`${column + dx},${row + dy}`) ?? []) found.push(item);
  }
  return found;
}

function hiddenSpans(from: Vec3, to: Vec3, site: number, hides: Occluder): [number, number][] {
  const result: [number, number][] = [];
  let start: number | null = null;
  for (let step = 0; step <= SAMPLES; step += 1) {
    const t = step / SAMPLES;
    const covered = hides(add(from, scale(sub(to, from), t)), site);
    if (covered && start === null) start = Math.max(0, t - 0.5 / SAMPLES);
    if (!covered && start !== null) {
      result.push([start, t - 0.5 / SAMPLES]);
      start = null;
    }
  }
  if (start !== null) result.push([start, 1]);
  return result;
}

function buriedShare(ball: Ball, hides: Occluder): number {
  let inside = 0;
  let covered = 0;
  for (let i = -3; i <= 3; i += 1) {
    for (let j = -3; j <= 3; j += 1) {
      const x = i / 3.5;
      const y = j / 3.5;
      if (x * x + y * y > 1) continue;
      inside += 1;
      const front = ball.radius * Math.sqrt(1 - x * x - y * y);
      if (hides([ball.at[0] + x * ball.radius, ball.at[1] + y * ball.radius, ball.at[2] + front], ball.site)) covered += 1;
    }
  }
  return inside ? covered / inside : 0;
}

function spans(hidden: readonly [number, number][]): number {
  return hidden.reduce((sum, [a, b]) => sum + (b - a), 0);
}

/**
 * The points an arrow's ink covers: three lines along it, its centre and either
 * edge of the shaft's halo, and the two barbs' tips.
 */
function envelope(tail: Point, head: Point, spec: ArrowSpec): Point[] {
  const length = Math.hypot(head[0] - tail[0], head[1] - tail[1]) || 1;
  const along: Point = [(head[0] - tail[0]) / length, (head[1] - tail[1]) / length];
  const across: Point = [-along[1], along[0]];
  const { shaft, barb } = arrowEnvelope(spec.size);
  const points: Point[] = [];
  for (let step = 0; step <= 8; step += 1) {
    const [x, y] = lerp(tail, head, step / 8);
    for (const side of [-1, 0, 1]) points.push([x + across[0] * shaft * side, y + across[1] * shaft * side]);
  }
  const neck = Math.max(0, length - Math.min(2.5 * barb, 0.6 * length));
  for (const side of [-1, 1]) {
    points.push([tail[0] + along[0] * neck + across[0] * barb * side, tail[1] + along[1] * neck + across[1] * barb * side]);
  }
  return points;
}

/**
 * How much the picture's crop grows if a mark covers `samples`: the added area
 * over itself plus the structure's, so a little growth costs its share of the
 * structure and no growth costs more than covering the whole mark would.
 */
function growth(scene: Scene, samples: readonly Point[]): number {
  const box = samples.reduce<Box>((most, [x, y]) => unite(most, { left: x, top: y, right: x, bottom: y }), scene.kept);
  return saturated(area(box) - area(scene.kept), area(scene.structure));
}

/** `added` against `whole`, rising like their ratio while small and never past 1. */
export function saturated(added: number, whole: number): number {
  return added > 0 ? added / (added + Math.max(1, whole)) : 0;
}

function markBox(mark: ArrowMark): Box {
  const reach = mark.kind === "arrow" ? arrowEnvelope(mark.spec.size).barb : mark.ring + arrowEnvelope(mark.spec.size).shaft;
  return {
    left: Math.min(mark.tail[0], mark.head[0]) - reach,
    top: Math.min(mark.tail[1], mark.head[1]) - reach,
    right: Math.max(mark.tail[0], mark.head[0]) + reach,
    bottom: Math.max(mark.tail[1], mark.head[1]) + reach,
  };
}

const unite = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
const area = (box: Box): number => Math.max(0, box.right - box.left) * Math.max(0, box.bottom - box.top);

/** How much of an arrow runs within reach of marks already placed. */
function crowding(tail: Point, head: Point, earlier: readonly ArrowMark[]): number {
  let worst = 0;
  for (const other of earlier) {
    const reach = other.kind === "arrow" ? 10 * other.spec.size : other.ring + 4;
    for (let step = 0; step <= 8; step += 1) {
      if (segmentDistance(lerp(tail, head, step / 8), other.tail, other.head) < reach) worst += 1 / 9;
    }
  }
  return worst;
}

function outside(points: readonly Point[], lens: Lens): number {
  return points.filter(([x, y]) => x < 0 || y < 0 || x > lens.width || y > lens.height).length / points.length;
}

function segmentDistance(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / length)) : 0;
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dy * t);
}

/** A camera-space direction's unit heading on screen, y down. */
function onScreen(direction: Vec3): Point {
  const length = Math.hypot(direction[0], direction[1]);
  return [direction[0] / length, -direction[1] / length];
}

/** The largest of `values`, or 0: a spread into `Math.max` overflows the stack past about 125k atoms. */
function largest(values: readonly number[]): number {
  let most = 0;
  for (const value of values) if (value > most) most = value;
  return most;
}

const degrees = (direction: Vec3): number => (Math.asin(Math.max(-1, Math.min(1, direction[2]))) * 180) / Math.PI;
const lerp = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
const normalised = (a: Vec3): Vec3 => scale(a, 1 / norm(a));
