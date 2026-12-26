import type { PointSet, RotationPivot, Vec3 } from "../types";

import { NOTCH, type WheelBindings } from "./wheel";
import type { EdgeDrag } from "./edge-repeat";

/**
 * Every way the scene can be moved: mouse, trackpad, touch screen and pen.
 *
 * Every event is taken at the capture phase, one level up on the element
 * holding the canvas. That began as a way of shutting a library's own handlers
 * out — it installed them inside its constructor through
 * `Function.prototype.bind`, so replacing them was impossible and a later
 * listener on the canvas could not get in front of them either — and it is kept
 * because taking the whole of the input, rather than correcting parts of it, is
 * what makes the gestures below possible and what makes them cheap:
 *
 * - The conventional touch bindings rotate on one finger, pinch-zoom on two and
 *   pan only on three, so panning a scene with a thumb and forefinger — the
 *   gesture every map and every photo has taught — did nothing at all. Here two
 *   fingers pan, pinch and twist at once, because they are three readings of
 *   one gesture and nobody separates them while making it.
 * - A trackpad's two-finger scroll and its pinch arrive as the same `wheel`
 *   event, told apart only by the ctrl key the browser fakes for a pinch. Both
 *   used to zoom. Now a pinch zooms and a scroll pans, which is what those two
 *   gestures do everywhere else.
 * - Every one of them writes the camera through `setView`, in the event that
 *   moved it. A trackpad reports well over a hundred events a second and a
 *   pinch reports two streams of them, and none of them draws: a camera move
 *   changes no geometry, `setView` marks the scene dirty, and one picture is
 *   drawn on the next animation frame however many events came before it. The
 *   write is not itself put off to an animation frame. One that was ran after
 *   a playing band had already drawn that frame, so the turn showed a frame
 *   late here and a frame later again in every pane linked to this one.
 *
 * One gesture means one thing for as long as it lasts. Both devices used to
 * change their minds halfway through a single movement, and in both cases the
 * second half of the movement was lost:
 *
 * - A trackpad's meaning was decided afresh on every wheel event, from deltas
 *   that only sometimes say what device sent them. A two-finger drag that
 *   started straight down could be read as a wheel and zoom, and then, once it
 *   turned across, had no vertical left to zoom with and did nothing at all.
 *   The reading is taken once per burst of events and held until the fingers
 *   stop — except that a sideways delta, which a wheel has no way to produce,
 *   is proof of a surface and overrules a guess made from weaker evidence.
 * - A finger the browser cancels is not a finger that was lifted, and the two
 *   arrive at the same handler. Treating a cancel as a lift promoted whichever
 *   finger was left into a turn, so a two-finger pan that lost one finger to
 *   the browser carried on rotating the scene under the other. A cancel now
 *   ends the gesture, and hands the remaining fingers a fresh one.
 *
 * Rotation is the trackball formula the scene has always turned on, written
 * out in `pivot.ts` so that
 * the turn and the translation that holds a pivot still can be written in the
 * same breath instead of as a frame drawn wrong and then corrected. The roll a
 * twist asks for is there too, held about the point between the fingers. What
 * the turn is held about is the panel's to say, and by default it is the middle
 * of what is on the canvas rather than whatever the drag landed on: see
 * `pivotFor`.
 */

/** What one wheel notch does to the apparent size of the scene. */
export const ZOOM_PER_NOTCH = 1.25;

/** The zoom factor for a scroll of one pixel, so notches compose smoothly. */
export const ZOOM_RATE = Math.log(ZOOM_PER_NOTCH) / NOTCH;

/** As far as one event may zoom, so a flung trackpad cannot jump the scene. */
export const MAX_NOTCHES = 4;

/** How far two fingers must turn before a twist is taken for a twist. */
export const TWIST_THRESHOLD = (12 * Math.PI) / 180;

/** How far apart two fingers must be, in pixels, for their angle to mean much. */
export const TWIST_SPREAD = 48;

/** A drag of the lattice box: told each move how far it has gone, and when it ends. */
export interface BoxDrag {
  move(world: Vec3, snap: boolean): void;
  end(): void;
}

export interface ControlHandlers {
  /** Alt+wheel: a signed number of steps towards or away from a foggier scene. */
  onFogStep(steps: number): void;
  /** A plain scroll left to the page around the scene, for the overlay that says how to reach the scene. */
  onScrollPassed?(): void;
  /** Every world point currently drawn, for deciding what a gesture landed on. */
  points(): PointSet;
  /** What each kind of scroll should do, as the Interaction app currently has it. */
  scroll(): WheelBindings;
  /** What a drag should turn the scene about, as the settings currently have it. */
  rotateAbout(): RotationPivot;
  /** Whether turning two fingers should roll the scene, as the settings have it. */
  twist(): boolean;
  /**
   * Whether a left drag moves the lattice box rather than turning the scene: the
   * mover for this drag, told each move how far the pointer has gone since it
   * started, in world coordinates on the plane of the screen, or null to turn.
   */
  moveBox?(): BoxDrag | null;
  /** Whether a press at this point lands on an outer edge of the lattice box: the drag that repeats the cell, or null. */
  gripEdge?(clientX: number, clientY: number, touch: boolean): EdgeDrag | null;
  /** The cursor the pointer shows, with no button down, when it rests on an edge `gripEdge` would take; null off every edge. */
  edgeCursor?(clientX: number, clientY: number): string | null;
  /** Whether a click picks an atom: only while the Selection tab is open. */
  picking(): boolean;
  /** A click, while `picking`: where it landed, and whether it adds to what is picked. */
  onPick(clientX: number, clientY: number, additive: boolean, touch: boolean): void;
  /** Whether somebody listens for clicks, whatever page is open. */
  clicking?(): boolean;
  /** A click, while `clicking`. */
  onClick?(clientX: number, clientY: number): void;
  /** Where the pointer rests with no button down, at most once a display frame, and null once it has left. */
  onHover?(at: { x: number; y: number } | null): void;
}

/** How far a mouse or a pen may wander, in pixels, and still have clicked. */
export const CLICK_SLOP = 4;

/** A fingertip wanders further than a mouse while it rests. */
export const TOUCH_CLICK_SLOP = 10;

/** How long a press may last and still be a click, in milliseconds. */
export const CLICK_TIME = 500;

/** A press that may yet be a click, while the Selection tab picks atoms or somebody listens for clicks. */
export interface Press {
  /** Whether it picks for the Selection tab, rather than only being told to who listens. */
  picks: boolean;
  pointer: number;
  x: number;
  y: number;
  at: number;
  shift: boolean;
  touch: boolean;
}

/** What a rotation is turning the scene around, and where that point must stay. */
export interface Pivot {
  point: Vec3;
  target: Vec3;
}

/** A pointer the canvas is currently following. */
export interface Contact {
  x: number;
  y: number;
}

/**
 * The gesture in progress.
 *
 * `turn` is measured from where it began, because the trackball formula is: the
 * rotation is a function of the whole drag, not a sum of steps. `pan` and
 * `fingers` are measured from the last frame, because a translation, a scale
 * and a roll do compose, and reading them incrementally is what lets fingers be
 * added and lifted mid-gesture without the scene jumping.
 *
 * `twist` and `rolling` are the gate a roll has to pass, described at `rollFor`.
 */
export type Gesture =
  | { kind: "turn"; pointer: number; startX: number; startY: number; view: number[]; pivot: Pivot | null }
  | { kind: "pan"; pointer: number; x: number; y: number }
  | { kind: "box"; pointer: number; startX: number; startY: number; snap: boolean; drag: BoxDrag }
  | { kind: "repeat"; pointer: number; startX: number; startY: number; drag: EdgeDrag }
  | { kind: "fingers"; x: number; y: number; spread: number; angle: number | null; twist: number; rolling: boolean }
  | null;

/** What a set of contacts reads as: a centre, a spread, and a line's angle. */
export interface Reading {
  x: number;
  y: number;
  spread: number;
  /** The angle of the line between two fingers, or null when there aren't two. */
  angle: number | null;
}

/** The centre of a set of contacts, how far they are spread, how they are turned. */
export function measure(contacts: Iterable<Contact>): Reading | null {
  const all = [...contacts];
  if (!all.length) return null;
  let x = 0;
  let y = 0;
  for (const contact of all) {
    x += contact.x;
    y += contact.y;
  }
  x /= all.length;
  y /= all.length;
  let spread = 0;
  for (const contact of all) spread += Math.hypot(contact.x - x, contact.y - y);
  // Twice the mean distance from the centre is the separation when there are
  // two fingers, and degrades sensibly when a third joins them.
  //
  // The angle is only defined for a pair. Contacts keep the order they landed
  // in, so the same finger stays the first one for as long as the gesture
  // lasts, which is what makes one frame's angle comparable with the next's.
  const angle = all.length === 2 ? Math.atan2(all[1].y - all[0].y, all[1].x - all[0].x) : null;
  return { x, y, spread: (2 * spread) / all.length, angle };
}

/**
 * How far a twist should roll the scene this frame, in radians.
 *
 * The angle of the line between two fingers is what a twist is measured by, and
 * it is read only when there are exactly two of them and they are far enough
 * apart for that line to mean anything: fingertips a centimetre apart swing
 * through tens of degrees on a wobble nobody intended.
 *
 * Nothing turns until the twist has accumulated past a threshold, and when it
 * does the threshold is subtracted rather than released, so the roll starts from
 * nothing instead of jumping the twelve degrees it took to be believed. Every
 * touch platform gates a rotation this way, and the gate is what keeps a
 * two-finger pan — which is never quite parallel — from rolling as it travels.
 *
 * The gate lives on the gesture and is advanced here, because whether the
 * threshold has been passed is part of the gesture and not of the frame.
 *
 * Screen angles grow clockwise, the screen's y axis pointing down where the
 * camera's points up, so the roll is the negative of the twist.
 */
export function rollFor(
  gesture: { angle: number | null; twist: number; rolling: boolean },
  now: Reading,
  enabled: boolean,
): number {
  if (!enabled) return 0;
  if (gesture.angle === null || now.angle === null || now.spread < TWIST_SPREAD) return 0;
  let delta = now.angle - gesture.angle;
  // The shorter way round, so a pair crossing the half-turn does not spin.
  if (delta > Math.PI) delta -= 2 * Math.PI;
  else if (delta < -Math.PI) delta += 2 * Math.PI;
  if (gesture.rolling) return -delta;
  gesture.twist += delta;
  if (Math.abs(gesture.twist) < TWIST_THRESHOLD) return 0;
  gesture.rolling = true;
  return -(gesture.twist - Math.sign(gesture.twist) * TWIST_THRESHOLD);
}