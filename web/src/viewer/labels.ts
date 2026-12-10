import { saturated, type ArrowMark, type Ball, type Lens, type Rod } from "./arrows";
import { arrowReach } from "./arrow-paint";
import {
  area, boundsOf, boxAround, boxesMeet, boxMeetsDisc, boxMeetsSegment, boxSamples, bucketed, dist, inflate, largest, leaderTo,
  lerp, lineSamples, mean3, near, near3, pointSegment, segmentDistance, segmentsCross, unit, unite, type Box, type Disc, type Point, type Segment,
} from "./label-geometry";

/**
 * Where each text label of a picture stands beside its group of atoms, and where each callout stands out on its leader.
 *
 * Nothing here draws; `label-paint.ts` does. Positions are CSS pixels on the
 * canvas, y down. A label is a box anchored by the edge that faces its group:
 * to the right of the group its left edge, vertically centred on the group's
 * centre; above it, its bottom edge, centred across. Sixteen directions round
 * the group's centre on screen; in each the box is pushed out until it clears
 * every atom and bond of the group by `margin`, which is the label *beside* its
 * group. A label that may take a leader also stands 1, 2, 4 and 6 em further
 * out, joined to the nearest atom of its group by a thin straight line. A
 * callout stands only further out, always on its leader; its target may be a
 * point of the scene (a dot marks it) or a cavity's marker.
 *
 * What a label may never do is a hard rule, so a layout that breaks one is
 * taken only when nothing else is left, and the label is reported crowded:
 * cover an arrow or another label, run its leader across another's, or leave
 * the canvas. Among the rest, the cost is what the label covers of other atoms
 * and bonds, how much the picture's crop grows for it (one sum for every mark,
 * so two marks in one margin pay for it once), its leader, and a side
 * preference worth at most 0.01: right, left, above, below, then the diagonals.
 * A group that also carries a motion arrow slightly prefers its label on the
 * arrow's tail side. A place the label held in the plan before (`kept`, the
 * live canvas's) is cheaper by `STAY`, so a label moves only for a clearly
 * better place: hysteresis, as in Hedgehog labeling (Tatzgern et al., IEEE VR
 * 2014) and the temporal-coherence study of Madsen et al. (IEEE TVCG 2016).
 *
 * Labels are first placed one by one, the most constrained first, and then
 * swept: each in turn is lifted and placed again against all the others, for
 * as long as some label finds a cheaper place, up to five times. So an early
 * label yields space a later one needs. After Christensen, Marks and Shieber
 * (ACM TOG 1995), whose discrete gradient descent this is. Two leaders that
 * still cross then trade places, each label taking its place nearest the
 * other's, when that is cheaper: the swap that removes crossings in external
 * labeling (Ali, Hartmann and Strothotte, WSCG 2005; Bekos, Niedermann and
 * Nöllenburg, CGF 2019).
 */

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
  /** A callout: it always stands out on its leader, never touching what it names, and the live canvas places it too, again as the view moves. */
  callout?: boolean;
  /** What it names in place of atoms (`sites` then empty): a point of the scene in cartesian angstrom, or a cavity's marker by its label. */
  target?: LabelTarget;
}

export type LabelTarget = { point: [number, number, number] } | { cavity: string };

/** A place among a label's candidates: its direction round the group (0 to 15, -1 for `at`) and how far out (-1 beside, else the step of `FURTHER`). */
export interface Slot {
  direction: number;
  reach: number;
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
  /** Where a dot marks a bare point the leader names, CSS pixels; null for atoms and cavities, which are drawn. */
  pointer: Point | null;
  slot: Slot;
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
  /** The place each label held in the plan before, which it keeps unless another is cheaper by `STAY`. */
  kept?(spec: LabelSpec, index: number): Slot | null;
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
/** What a label's place in the plan before is worth against any other: enough to hold through small turns of the view. */
export const STAY = 0.12;

interface Option {
  box: Box;
  leader: [Point, Point] | null;
  place: LabelMark["place"];
  /** Unit direction from the group's centre on screen, y down; null for `at`. */
  heading: Point | null;
  /** Fixed costs: side preference, the leader, an ambiguous place without one. */
  base: number;
  slot: Slot;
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
  kept: Slot | null;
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
  for (const [index, spec] of input.specs.entries()) {
    const balls = input.group(spec);
    if (!balls.length) {
      omitted.push({ text: spec.text, reason: unseen(spec) });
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
      kept: input.kept?.(spec, index) ?? null,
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
    const stays = one.kept && one.kept.direction === option.slot.direction && one.kept.reach === option.slot.reach ? STAY : 0;
    return {
      total: HARD * hard + coverage + 0.25 * crossing + 0.3 * growth + option.base + 0.02 * headSide - stays,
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
  untangle(chosen as Option[], prepared, cost);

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
      pointer: one.spec.target && "point" in one.spec.target ? one.own[0].at : null,
      slot: option.slot,
    };
  });
  return { labels, omitted };
}

/** Why a label whose target is not drawn in front of the camera gets nothing. */
function unseen(spec: LabelSpec): string {
  if (spec.target && "point" in spec.target) return "its point stands behind the camera";
  if (spec.target) return `cavity ${spec.target.cavity}'s marker is not drawn; show_cavities=True draws it`;
  return "none of its atoms is drawn in front of the camera";
}

/**
 * Two leaders that cross trade places: each label takes its candidate nearest the other's box, kept when the two then
 * cost less together. Crossing leaders are a hard rule, so the trade is taken whenever it uncrosses them without
 * breaking another; a few rounds reach crossings a trade itself made.
 */
function untangle(chosen: Option[], prepared: readonly Prepared[], cost: (index: number, option: Option, chosen: (Option | null)[]) => { total: number }): void {
  const middle = (box: Box): Point => [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  const toward = (index: number, goal: Box): Option => {
    let pick = chosen[index];
    let nearest = Infinity;
    for (const option of prepared[index].options) {
      const apart = dist(middle(option.box), middle(goal));
      if (apart < nearest) {
        nearest = apart;
        pick = option;
      }
    }
    return pick;
  };
  for (let round = 0; round < 3; round += 1) {
    let traded = false;
    for (let a = 0; a < chosen.length; a += 1) {
      for (let b = a + 1; b < chosen.length; b += 1) {
        const [first, second] = [chosen[a], chosen[b]];
        if (!first.leader || !second.leader || !segmentsCross(first.leader[0], first.leader[1], second.leader[0], second.leader[1])) continue;
        const trial = [...chosen];
        trial[a] = toward(a, second.box);
        trial[b] = toward(b, first.box);
        const before = cost(a, first, chosen).total + cost(b, second, chosen).total;
        const after = cost(a, trial[a], trial).total + cost(b, trial[b], trial).total;
        if (after < before - 1e-9) {
          chosen[a] = trial[a];
          chosen[b] = trial[b];
          traded = true;
        }
      }
    }
    if (!traded) break;
  }
}

/** Every place a label may stand: beside its group in sixteen directions, further out with a leader, or where `at` says; a callout only further out. */
function options(spec: LabelSpec, measured: Measured, own: Disc[], ownSticks: readonly Segment[], centre3: [number, number, number], lens: Lens): Option[] {
  const halo = haloOf(spec) * spec.size;
  const { width, height } = measured;
  const extent = boundsOf(own);
  const centre: Point = [(extent.left + extent.right) / 2, (extent.top + extent.bottom) / 2];
  const boxAt = (middle: Point): Box => ({ left: middle[0] - width / 2, top: middle[1] - height / 2, right: middle[0] + width / 2, bottom: middle[1] + height / 2 });
  const leaderFor = (box: Box, force: boolean): [Point, Point] | null => {
    const { line, length } = leaderTo(box, centre, own, halo + CLEAR, CLEAR);
    return force || length > LEADER_GAP + halo + CLEAR ? line : null;
  };

  if (spec.at) {
    const middle = lens.screen([centre3[0] + spec.at[0], centre3[1] + spec.at[1], centre3[2]]);
    const box = boxAt(middle);
    return [{ box, leader: spec.callout || spec.leader ? leaderFor(box, !!spec.callout) : null, place: "at", heading: null, base: 0, slot: { direction: -1, reach: -1 } }];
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
    if (!spec.cavity && !spec.callout) found.push({ box: beside, leader: null, place: "beside", heading, base: preference, slot: { direction: k, reach: -1 } });
    if (!spec.leader && !spec.callout) continue;
    for (const [reach, em] of FURTHER.entries()) {
      const box = placeAt(high + em * spec.size);
      const leader = leaderFor(box, true);
      const length = leader ? dist(leader[0], leader[1]) : 0;
      const away = spec.callout ? 0 : 0.15;
      found.push({ box, leader, place: "away", heading, base: preference + away + (0.02 * length) / spec.size, slot: { direction: k, reach } });
    }
  }
  return found;
}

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

