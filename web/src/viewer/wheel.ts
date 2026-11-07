import type { AltScroll, CtrlScroll, PlainScroll, ScrollGesture } from "../types";
import { bypass, fogKey, pinch } from "../lib/platform";

/**
 * What one wheel event over the scene does, under the bindings the Interaction
 * app holds (`spec/panel/interaction.md`).
 *
 * `page` is a scroll the scene does not take: the event is left alone, so the
 * notebook around the scene scrolls, and the overlay says how to reach the scene.
 */
export type WheelAction = "page" | "fog" | "zoom" | "pan";

export interface WheelBindings {
  plain: PlainScroll;
  reading: ScrollGesture;
  ctrl: CtrlScroll;
  alt: AltScroll;
}

export interface WheelInput {
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  deltaMode: number;
  deltaX: number;
  deltaY: number;
  timeStamp: number;
}

/** A notch, in the pixels a browser reports for one. */
export const NOTCH = 100;

/** How long a gap in wheel events separates one gesture from the next, in ms. */
const WHEEL_GAP = 150;

/** Whether this page is a frame inside another page, which is how a notebook shows the viewer. */
export function embedded(): boolean {
  return typeof window !== "undefined" && window.parent !== window;
}

/** Unfocused Auto scrolls an embedded page; focused Auto pans the scene. */
export function plainScrollIsPage(plain: PlainScroll, inFrame: boolean = embedded(), focused = false): boolean {
  return plain === "page" || (plain === "auto" && inFrame && !focused);
}

/** A wheel event's deltas in pixels, whatever unit the browser chose to use. */
export function wheelPixels(event: WheelInput): { x: number; y: number } {
  const perNotch = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1;
  return { x: event.deltaX * perNotch, y: event.deltaY * perNotch };
}

/**
 * Whether a wheel event came from something with two fingers on it.
 *
 * A wheel clicks through whole notches, reported as a round hundred-odd pixels
 * straight down, while a trackpad reports the small, often fractional, frequently
 * sideways deltas of a finger sliding. Neither signature is proof, so the reading
 * is only updated when one of them is unmistakable and the last confident answer
 * stands in between.
 */
export function precisePointer(event: WheelInput, previous: boolean): boolean {
  if (event.deltaMode !== 0) return false;
  if (event.deltaX !== 0) return true;
  if (!Number.isInteger(event.deltaY)) return true;
  if (Math.abs(event.deltaY) >= NOTCH) return false;
  if (event.deltaY !== 0 && Math.abs(event.deltaY) < 40) return true;
  return previous;
}

/**
 * Reads a stream of wheel events, one burst at a time.
 *
 * One burst of wheel events is one movement of one hand, and a plain scroll the
 * scene takes means one thing throughout it: a gap ends it, and until then the
 * reading taken at the start stands, so a drag cannot become a zoom on the corner
 * it turns. A non-zero `deltaX` is proof of a surface, and proof overrules a
 * guess: a two-finger drag first read as a wheel pans from its first sideways event.
 */
export function wheelReader(mac?: boolean, inFrame?: boolean) {
  let precise = false;
  let at = -Infinity;
  let pan: boolean | null = null;
  return (event: WheelInput, bindings: WheelBindings, focused = false): WheelAction => {
    precise = precisePointer(event, precise);
    if (pinch(event, precise, mac)) return "zoom";
    if (bypass(event, mac)) return bindings.ctrl;
    if (fogKey(event) && bindings.alt === "fog") return "fog";
    if (plainScrollIsPage(bindings.plain, inFrame, focused)) return "page";
    if (bindings.plain === "auto" && focused) return "pan";
    if (event.timeStamp - at > WHEEL_GAP) pan = null;
    at = event.timeStamp;
    const mode = bindings.reading;
    if (pan === null || (!pan && mode === "auto" && event.deltaX !== 0)) {
      pan = mode === "pan" || (mode === "auto" && precise);
    }
    return pan ? "pan" : "zoom";
  };
}
