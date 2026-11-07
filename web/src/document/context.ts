/**
 * The one way the page reads a periodic context's per-site envelope, whatever
 * form it arrived in.
 *
 * A context carries `tracks` and its four boxes either as lists (every small
 * scene, a still structure's own context, every test fixture) or as typed
 * columns (a large scene, three values a site for a point). Feature code asks
 * `envelopeOf(context)` rather than indexing either. A point handed back is the
 * caller's to read, never to write: for lists it is the context's own.
 */
import type { PeriodicContext, Vec3 } from "../types";
import { packedContext } from "./codec";

export interface Envelope {
  /** How many sites it tracks. */
  readonly length: number;
  track(site: number): number;
  low(site: number): Vec3;
  high(site: number): Vec3;
  fractionalLow(site: number): Vec3;
  fractionalHigh(site: number): Vec3;
}

type Box = "low" | "high" | "fractionalLow" | "fractionalHigh";

const known = new WeakMap<object, Envelope>();

export function envelopeOf(context: PeriodicContext): Envelope {
  let envelope = known.get(context);
  if (!envelope) known.set(context, (envelope = envelopeIn(packedContext(context) ?? context)));
  return envelope;
}

/** Each field read when asked, not when the envelope is made: a still structure's context works its boxes out only when read. */
function envelopeIn(context: PeriodicContext): Envelope {
  const box = (key: Box) => (site: number): Vec3 => {
    const points = context[key];
    return Array.isArray(points) ? points[site] : [points[3 * site], points[3 * site + 1], points[3 * site + 2]];
  };
  return {
    get length() {
      return context.tracks.length;
    },
    track: (site) => context.tracks[site],
    low: box("low"),
    high: box("high"),
    fractionalLow: box("fractionalLow"),
    fractionalHigh: box("fractionalHigh"),
  };
}

/**
 * Whether periodic context may be drawn for this scene at all.
 *
 * Only a sequence of frames has it: a single frame opens with it off and its switch greyed (user, 2026-11-06:
 * "single frame periodic context default off with switch disabled"). The setting itself is left as it is, so a
 * trajectory opened afterwards keeps the person's choice; every reader asks `contextShown` instead of the setting.
 */
export function contextAllowed(document: { frames?: { count: number }; periodicContext?: { id: string } }): boolean {
  // A run's context is laid out for the run (its id names the band of frames); a still structure's is "single".
  return (document.frames?.count ?? 1) > 1 || (document.periodicContext !== undefined && document.periodicContext.id !== "single");
}

/** Periodic context as drawn: the setting, and only on a scene of more than one frame. */
export function contextShown(settings: { showPeriodicContext: boolean }, document: { frames?: { count: number }; periodicContext?: { id: string } }): boolean {
  return settings.showPeriodicContext && contextAllowed(document);
}
