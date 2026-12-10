import type { Ball, Lens, Rod } from "./arrows";
import { haloOf, planLabels, type LabelMark, type LabelSpec, type Measured, type Slot } from "./labels";
import { boundsOf, dist, leaderTo, type Box, type Disc, type Point } from "./label-geometry";

/**
 * Callouts on the live canvas: each label stands out on a leader to what it names, placed by the picture's own planner
 * (`labels.ts`) against every atom, bond and text on screen, and kept steady as the view turns, zooms, pans and plays.
 *
 * A callout's place is held as an offset on screen from the middle of what it names, so between two plans it follows
 * its target exactly and its leader is drawn again from the box to the target on every draw. The plan is made again at
 * most every `REPLAN_MS` while the view moves, and once more when it comes to rest, rather than on every draw: a limited
 * update rate, which Madsen et al. (IEEE TVCG 2016) found easier to follow than a continuous one. In each plan a
 * callout keeps its place unless another is cheaper by `STAY` or its own now breaks a hard rule (hysteresis, as in
 * Hedgehog labeling, Tatzgern et al., IEEE VR 2014). When it does move it glides to the new place, its offset closing
 * by `1 - e^{-t/GLIDE_MS}`, rather than jumping: the continuous change Vaaraniemi, Treib and Westermann (WSCG 2012)
 * keep a layout temporally coherent with.
 */

/** How often, at most, callouts are placed again while the view moves, ms. */
export const REPLAN_MS = 150;
/** The glide's time constant, ms. */
export const GLIDE_MS = 90;
/** Within this many CSS pixels of its new place a gliding callout is there. */
const ARRIVED = 0.5;
/** Clearance kept beyond a label's halo, CSS pixels, as the planner keeps it. */
const CLEAR = 2;

interface Held {
  slot: Slot;
  /** Its planned offset from the middle of its target, and the offset it is drawn at now, CSS pixels. */
  goal: Point;
  shown: Point;
  width: number;
  height: number;
  baseline: number;
  crowded: boolean;
}

/** What the live canvas remembers of its callouts from one draw to the next. */
export class CalloutMemory {
  held = new Map<string, Held>();
  plannedAt = -Infinity;
  drawnAt = -Infinity;
  /** In how many ms the canvas should be drawn again for its callouts (a glide, or the plan once the view is still), or null. */
  again: number | null = null;
}

/** One callout on the canvas now: its key, unique among the scene's labels, and the drawn things it names, in camera space. */
export interface LiveCallout {
  key: string;
  spec: LabelSpec;
  own: Ball[];
}

export interface CalloutScene {
  callouts: readonly LiveCallout[];
  /** Everything a callout keeps off: the atoms and bonds drawn, and the boxes of the text already on the canvas. */
  balls: readonly Ball[];
  rods: readonly Rod[];
  taken: readonly { left: number; top: number; width: number; height: number }[];
  lens: Lens;
  measure(spec: LabelSpec): Measured & { baseline: number };
}

/** Whether the callouts are to be placed again at `now`: the last plan is `REPLAN_MS` old, or a callout has none. */
export function calloutsDue(memory: CalloutMemory, now: number, keys: readonly string[]): boolean {
  return now - memory.plannedAt >= REPLAN_MS || keys.some((key) => !memory.held.has(key));
}

/** A drawn offset moved toward its goal over `elapsed` ms, and set on it once it is within `ARRIVED`. */
export function glide(shown: Point, goal: Point, elapsed: number): Point {
  const closed = 1 - Math.exp(-Math.max(0, elapsed) / GLIDE_MS);
  const next: Point = [shown[0] + (goal[0] - shown[0]) * closed, shown[1] + (goal[1] - shown[1]) * closed];
  return dist(next, goal) < ARRIVED ? goal : next;
}

/** Every callout as it stands on the canvas at `now`, ms on the page's clock; `memory.again` says when to draw again. */
export function placeCallouts(memory: CalloutMemory, now: number, scene: CalloutScene): LabelMark[] {
  const { lens } = scene;
  const discsOf = (own: readonly Ball[]): Disc[] => own.map((ball) => ({ at: lens.screen(ball.at), radius: ball.radius / lens.perPixel(ball.at) }));
  const middleOf = (discs: readonly Disc[]): Point => {
    const box = boundsOf(discs);
    return [(box.left + box.right) / 2, (box.top + box.bottom) / 2];
  };
  const drawn = scene.callouts.filter((callout) => callout.own.length);
  const keys = drawn.map((callout) => callout.key);
  const replanned = calloutsDue(memory, now, keys);
  if (replanned) {
    const keyOf = new Map(drawn.map((callout) => [callout.spec, callout.key]));
    const ownOf = new Map(drawn.map((callout) => [callout.spec, callout.own]));
    const { labels } = planLabels({
      specs: drawn.map((callout) => callout.spec),
      group: (spec) => ownOf.get(spec) ?? [],
      balls: scene.balls,
      rods: scene.rods,
      lens,
      marks: [],
      taken: scene.taken,
      measure: scene.measure,
      kept: (spec) => memory.held.get(keyOf.get(spec)!)?.slot ?? null,
    });
    const planned = new Set<string>();
    for (const label of labels) {
      const key = keyOf.get(label.spec)!;
      const middle = middleOf(discsOf(ownOf.get(label.spec)!));
      const goal: Point = [label.box.left + label.box.width / 2 - middle[0], label.box.top + label.box.height / 2 - middle[1]];
      const before = memory.held.get(key);
      memory.held.set(key, {
        slot: label.slot, goal, shown: before?.shown ?? goal,
        width: label.box.width, height: label.box.height, baseline: label.baseline, crowded: label.crowded,
      });
      planned.add(key);
    }
    for (const key of [...memory.held.keys()]) if (!planned.has(key)) memory.held.delete(key);
    memory.plannedAt = now;
  }
  const elapsed = Math.min(100, now - memory.drawnAt);
  memory.drawnAt = now;
  let gliding = false;
  const marks: LabelMark[] = [];
  for (const callout of drawn) {
    const held = memory.held.get(callout.key);
    if (!held) continue;
    held.shown = glide(held.shown, held.goal, elapsed);
    gliding ||= held.shown !== held.goal;
    const discs = discsOf(callout.own);
    const middle = middleOf(discs);
    const box: Box = {
      left: middle[0] + held.shown[0] - held.width / 2, top: middle[1] + held.shown[1] - held.height / 2,
      right: middle[0] + held.shown[0] + held.width / 2, bottom: middle[1] + held.shown[1] + held.height / 2,
    };
    const halo = haloOf(callout.spec) * callout.spec.size;
    marks.push({
      text: callout.spec.text,
      sites: callout.spec.sites,
      spec: callout.spec,
      color: callout.spec.color,
      box: { left: box.left, top: box.top, width: held.width, height: held.height },
      baseline: held.baseline,
      leader: leaderTo(box, middle, discs, halo + CLEAR, CLEAR).line,
      place: callout.spec.at ? "at" : "away",
      crowded: held.crowded,
      pointer: callout.spec.target && "point" in callout.spec.target ? discs[0].at : null,
      slot: held.slot,
    });
  }
  memory.again = gliding ? 16 : replanned ? null : Math.max(0, memory.plannedAt + REPLAN_MS - now);
  return marks;
}
