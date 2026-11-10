
import type { Settings } from "../types";

/** How long a marker takes to arrive, which is the step duration or nothing. */
export function arrivalDuration(settings: Settings): number {
  return settings.transition === "morph" ? settings.transitionDuration : 0;
}

export { markerArrival } from "../engine/marker-arrival";
