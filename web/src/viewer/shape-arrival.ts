
import type { Settings } from "../types";

/** How long a marker takes to arrive, which is the step duration or nothing. */
export function arrivalDuration(settings: Settings): number {
  return settings.transition === "morph" ? settings.transitionDuration : 0;
}

/**
 * How solid an arriving marker is drawn right now, between nothing and itself.
 *
 * A cavity search takes about half a second, and a person normally asks for one
 * long after the frames are on screen — so markers are a layer that appears,
 * and a layer that appears should arrive. Read by the labels as well, which
 * carry their own opacity: a badge that appeared while its own marker was still
 * fading in would be the two halves of one object disagreeing about what time
 * it is.
 */
export function markerArrival(bornAt: number, now: number, duration: number): number {
  if (duration <= 0 || !bornAt) return 1;
  return Math.max(0, Math.min(1, (now - bornAt) / duration));
}