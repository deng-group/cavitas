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

type ContextDocument = { frames?: { count: number }; periodicContext?: { id: string } };

/** Whether the scene is a sequence of more than one frame, whose periodic context covers the run. */
export function isSequence(document: ContextDocument): boolean {
  // A run's context is laid out for the run (its id names the band of frames); a still structure's is "single".
  return (document.frames?.count ?? 1) > 1 || (document.periodicContext !== undefined && document.periodicContext.id !== "single");
}

/**
 * Periodic context as drawn. A sequence's is the setting. A single frame has no run for "auto" to cover, so its periodic
 * context is the padding copies of "manual" coverage alone (user, 2026-12-07: periodic context for single structures,
 * with guests left out; before, a single frame had none, user 2026-11-06). Its switch, turned on, asks for "manual".
 */
export function contextShown(settings: { showPeriodicContext: boolean; periodicContext: "auto" | "manual" }, document: ContextDocument): boolean {
  return settings.showPeriodicContext && (isSequence(document) || settings.periodicContext === "manual");
}
