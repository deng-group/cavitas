import { htmlBoot } from "../../state/html-boot";
import { fitCost, freshFit, freshSmoother, predictedCost, slopeOf, smoothCost, type AffineFit, type CostSmoother } from "./governor-model";

/**
 * The frame-cost governor (`spec/rendering/full-view.md`, "The frame-cost governor"): while the view moves or plays
 * on a card too slow for it, the scene's canvas is drawn at a lower density. Since 2026-11-29 (`spec/rendering/md60.md`,
 * the second rendering advice) an integral law sets the area from the whole frame's cost read as affine in the area
 * (`gl/governor-model.ts`), holding the smoothed cost plus twice its deviation at a budget of 14 ms; the steps follow
 * the area, down at once, up one at a time with a margin, never under the floor but for the last-resort shares
 * (0.30, 0.25) after the law has asked for less for several windows. A step makes no surface
 * (`gpu/drawer-present.ts`), and a step up that is undone at once makes the next wait twice as long. At rest it is
 * drawn at full density; a pause keeps the share.
 *
 * A frame's cost is what the backend measured the card's last finished frame to take, from submission to completion,
 * work queued before it included (WebGPU, whose queue does not hold the page's frames back). Only the WebGPU frame is
 * drawn at a share of its canvas: WebGL's canvas would be sized again, which costs the page tens of milliseconds a
 * step.
 */

/**
 * The least share the steps go down to: 0.35, or `window.__CAVITAS_GOVERNOR_FLOOR__` read once at boot (0.5 stops at
 * half).
 */
const FLOOR = (() => {
  const asked = htmlBoot("__CAVITAS_GOVERNOR_FLOOR__");
  return typeof asked === "number" && asked > 0.1 && asked <= 0.5 ? asked : 0.35;
})();

/** Densities the scene steps through, as a share of the canvas's own: each about seven tenths of the area before it. */
export const GOVERNOR_STEPS: readonly number[] = [1, 0.85, 0.7, 0.6, 0.5, ...(FLOOR < 0.5 ? [Math.max(FLOOR, 0.42), FLOOR].filter((v, i, all) => all.indexOf(v) === i) : [])];

/**
 * The whole frame's cost a moving frame aims at, ms (the coordinator's 2026-11-29 budget, 0.8 of the display interval
 * for 60 Hz with margin): the law holds the smoothed cost plus twice its deviation at it. `__CAVITAS_GOVERNOR_BUDGET__`
 * (a number, ms) replaces it at boot.
 */
const BUDGET_MS = (() => {
  const asked = htmlBoot("__CAVITAS_GOVERNOR_BUDGET__");
  return typeof asked === "number" && asked > 2 && asked < 100 ? asked : 14;
})();
/** A window's cost over this, ms, under the display's 17.8 ms interval, also cuts the area at once in proportion. */
const SLOW_MS = 16.7;
/** A frame cost over this goes to the floor at once, without the frames a decision waits for. */
const VERY_SLOW_MS = 72;
/** The integral law's gain: under `stableGain(3)` (0.45), so a cost that arrives three windows late still settles. */
const GAIN = 0.3;
const STEPS_UP = htmlBoot("__CAVITAS_GOVERNOR_UP__") !== false;
/** Windows in a row whose area allows the step above before a step up; doubled after a step up undone within two windows. */
const UP_WINDOWS = 2;
const UP_WINDOWS_MOST = 16;
/** A step up is taken only where its area is at most this share of the area the law asks for. */
const UP_MARGIN = 0.9;
/** The step up to the whole share also goes from one sample to four, which costs about this much more than its area. */
const WHOLE_SAMPLES_COST = 2;
/**
 * Shares under the floor, the last resort (the coordinator's 2026-11-29 decision): entered one at a time only after the
 * law has asked for less than the floor's area for `LAST_RESORT_WINDOWS` windows in a row, and left once it asks for
 * the floor's area again. `__CAVITAS_GOVERNOR_LAST_RESORT__ = false` keeps the floor.
 */
const LAST_RESORT = htmlBoot("__CAVITAS_GOVERNOR_LAST_RESORT__") === false ? [] : [0.3, 0.25].filter((share) => share < FLOOR);
const LAST_RESORT_WINDOWS = 4;
/** Every share a ladder may stand on: the steps, then the last resort. */
const ALL_STEPS: readonly number[] = [...GOVERNOR_STEPS, ...LAST_RESORT];
const FLOOR_AT = GOVERNOR_STEPS.length - 1;
/** Frames a decision waits for after a step: the first is not counted, as its cost may still be the last step's. */
const WINDOW = 3;
/**
 * A gap between draws this long, or three frame costs if that is longer, is a pause: the frames measured before it are
 * not counted with those after it. On a card whose frame takes longer than the pause, every gap would otherwise be one.
 */
const PAUSE_MS = 100;
/** How long after the last moving draw the scene is drawn at full density again, or two frame costs if that is longer. */
const REST_MS = 150;

/**
 * `window.__CAVITAS_GOVERNOR__`, read once at boot: `false` keeps every frame at full density; a share between 0 and 1
 * draws every moving frame at that share whatever it costs, for checks on a card the governor would leave alone.
 */
const ASKED = htmlBoot("__CAVITAS_GOVERNOR__");
const ENABLED = ASKED !== false;
const FORCED = typeof ASKED === "number" && ASKED > 0 && ASKED <= 1 ? ASKED : null;

export interface Governor {
  /** The share of the canvas's width and height the next moving draw is made at, with this draw's time and the card's last frame cost counted. */
  moving(now: number, cost: number): number;
  /** The next draw whole, as at rest; the next motion starts at the share the last one settled on. */
  rest(): void;
  /** How long after a moving draw, at this frame cost, the view counts as at rest. */
  restAfter(cost: number): number;
  readonly scale: number;
}

/** What the governor carries between windows: the step, the area the law asks for, the cost model, and the step-up rule's counts. */
export interface Ladder {
  step: number;
  /** The area (share squared, the whole share counted `WHOLE_SAMPLES_COST` times) the law asks for. */
  area: number;
  smoother: CostSmoother;
  fit: AffineFit;
  /** Windows in a row whose asked area allowed the step above. */
  good: number;
  /** Windows that must be good before a step up. */
  need: number;
  /** Windows since the last step up. */
  sinceUp: number;
  /** The lowest step allowed now: the floor, or a last-resort step under it. */
  lowest: number;
  /** Windows in a row the law asked for less than the floor's area. */
  underFloor: number;
}

/** The area step `at` draws, the whole share's four samples counted as `WHOLE_SAMPLES_COST` times its area. */
export const areaOf = (at: number): number => ALL_STEPS[at] ** 2 * (at === 0 ? WHOLE_SAMPLES_COST : 1);

/** The share of step `at`. */
export const shareOf = (at: number): number => ALL_STEPS[at];

/**
 * The area the integral law asks for after a window whose typical cost was `typical` ms at `ladder`'s step:
 * a ← a + GAIN (B - 2 v - c) / K, the budget less twice the fit's smoothed deviation (at least half the budget), and over
 * `SLOW_MS` no more than the drawn area scaled down in proportion. Updates the smoother and the fit.
 */
function askedArea(ladder: Ladder, typical: number): { asked: number; model: number } {
  const drawn = areaOf(ladder.step);
  smoothCost(ladder.smoother, typical, predictedCost(ladder.fit, drawn, typical));
  fitCost(ladder.fit, drawn, typical);
  const headroom = Math.max(BUDGET_MS - 2 * ladder.smoother.deviation, BUDGET_MS / 2);
  const slope = slopeOf(ladder.fit, typical, drawn);
  let asked = ladder.area + (GAIN * (headroom - typical)) / slope;
  if (typical > SLOW_MS) asked = Math.min(asked, (drawn * headroom) / typical);
  // The model's own answer, a* = (B - 2 v - F) / K: what a step up must leave room under.
  return { asked, model: (headroom - Math.min(Math.max(ladder.fit.fixed, 0), typical)) / slope };
}

/** Let the ladder down one last-resort step after `LAST_RESORT_WINDOWS` windows asking under the floor, or back to the floor. */
function lastResort(ladder: Ladder, asked: number): void {
  if (asked >= areaOf(FLOOR_AT)) {
    ladder.underFloor = 0;
    ladder.lowest = FLOOR_AT;
    return;
  }
  ladder.underFloor = ladder.lowest === ladder.step ? ladder.underFloor + 1 : 0;
  if (ladder.underFloor < LAST_RESORT_WINDOWS || ladder.lowest >= ALL_STEPS.length - 1) return;
  ladder.lowest += 1;
  ladder.underFloor = 0;
}

/**
 * The next step after a window whose typical cost was `typical` ms: down at once to the first step whose area the law
 * allows, up one when the law and the model's a* have both allowed the step above with `UP_MARGIN` to spare for
 * `need` windows. A step down
 * within two windows of a step up doubles `need`. The asked area is held between the lowest step's and the whole
 * share's (anti-windup). Changes `ladder` in place.
 */
export function climb(ladder: Ladder, typical: number): void {
  ladder.sinceUp += 1;
  const { asked, model } = askedArea(ladder, typical);
  lastResort(ladder, asked);
  // Held between the lowest step's area and the least from which the step above is earned (anti-windup), so the law
  // neither winds up between two steps nor below the lowest.
  ladder.area = Math.min(areaOf(Math.max(ladder.step - 1, 0)) / UP_MARGIN, Math.max(areaOf(ladder.lowest), asked));
  let allowed = 0;
  while (allowed < ladder.lowest && areaOf(allowed) > ladder.area) allowed += 1;
  if (allowed > ladder.step) {
    if (ladder.sinceUp <= 2) ladder.need = Math.min(UP_WINDOWS_MOST, ladder.need * 2);
    ladder.step = allowed;
    ladder.good = 0;
    return;
  }
  if (ladder.step > ladder.lowest) ladder.step = ladder.lowest;
  if (!STEPS_UP || ladder.step === 0) return;
  ladder.good = areaOf(ladder.step - 1) <= UP_MARGIN * Math.min(ladder.area, model) ? ladder.good + 1 : 0;
  if (ladder.good < ladder.need) return;
  ladder.step -= 1;
  ladder.good = 0;
  ladder.sinceUp = 0;
}

/** A ladder at the whole share, as at rest. */
export const ladderAtRest = (): Ladder => ({ step: 0, area: areaOf(0), smoother: freshSmoother(), fit: freshFit(), good: 0, need: UP_WINDOWS,
  sinceUp: Infinity, lowest: FLOOR_AT, underFloor: 0 });

export function governorFor(): Governor {
  let ladder = ladderAtRest();
  let last = -Infinity;
  let costs: number[] = [];
  let resting = false;
  /** Moving draws left whose last frame cost may still be the resting picture's, drawn whole. */
  let afterRest = 0;
  const rest = (): void => {
    last = -Infinity;
    costs = [];
    resting = true;
    afterRest = 2;
  };
  return {
    get scale() {
      return shareOf(ladder.step);
    },
    moving(now: number, cost: number): number {
      if (!ENABLED) return 1;
      // The draw rest() asks for is the resting picture: whole, whatever the last frame cost.
      if (resting) {
        resting = false;
        last = now;
        return 1;
      }
      // A motion after a rest starts at the share the last motion settled on, never whole: starting whole and
      // stepping down again was a burst of slow frames at the start of every drag. The resting picture's cost is
      // not the moving frame's, so the first draws after it are not judged on it.
      if (afterRest > 0) {
        afterRest -= 1;
        last = now;
        costs = [];
        return FORCED ?? shareOf(ladder.step);
      }
      // A card that takes seconds a frame would take as many frames to be measured three times: one frame over
      // VERY_SLOW_MS goes straight to the floor, whether or not a motion has just begun.
      if (FORCED === null && cost > VERY_SLOW_MS) {
        ladder.step = FLOOR_AT;
        ladder.area = areaOf(FLOOR_AT);
        costs = [];
        last = now;
        return shareOf(ladder.step);
      }
      // A pause drops the window it interrupted but keeps the share: going whole at the next draw and stepping down
      // again was the 90 to 110 ms frames of a slow card's playback.
      const paused = now - last >= Math.max(PAUSE_MS, 3 * cost);
      last = now;
      if (paused) costs = [];
      if (FORCED !== null) return FORCED;
      // The first motion is judged at once on the whole frame drawn before it, rather than drawn whole for a window.
      if (paused && !ladder.fit.primed && ladder.step === 0 && cost > 0) climb(ladder, cost);
      if (paused) return shareOf(ladder.step);
      costs.push(cost);
      if (costs.length < WINDOW) return shareOf(ladder.step);
      const counted = costs.slice(1).sort((a, b) => a - b);
      costs = [];
      climb(ladder, counted[Math.floor(counted.length / 2)]);
      return shareOf(ladder.step);
    },
    rest,
    restAfter: (cost: number) => Math.max(REST_MS, 2 * cost),
  };
}
