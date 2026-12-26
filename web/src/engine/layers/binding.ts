/** Run-dependent acceptance, outside presentation. Contract: spec/engine/layers.md. */
import type { Source } from "../../core/source-types";
import { correspondence } from "../correspondence";
import type { Vec3 } from "../../types";
import { checkCharts, checkSettings } from "./checks";
import { columnReader, FrameFeed, framedNames, isFramed, once, payloadAt } from "./frames";
import { payloadReader, type BoundFrame, type Settled } from "./payload";
import { resourceArray, refuse, type Numeric, type Resource } from "./resources";
import type { LayerDescription } from "./schema";
import { replacing } from "./sample";
import { IdSchema } from "./values";

export type { BoundFrame } from "./payload";
export interface LayerContext {
  sites: number; frames: number; source?: Source; reservedSettings?: string[];
  /** A declared setting's value now; undefined leaves the layer the one it carries. */
  setting?(namespace: string, name: string): unknown;
  /** Hears a frame that could not be read. */
  failed?(error: unknown): void;
}
export interface BoundLayer {
  readonly description: LayerDescription;
  readonly resources: ReadonlyMap<string, Numeric>;
  /** A frame that is null is pending. */
  readonly frames: (BoundFrame | null)[];
  /** Whether every frame holds the same shapes, their arrays read a frame at a time. */
  readonly framed: boolean;
  /** A value, or the setting that stands for it, as it is now. */
  value<T>(held: T): Exclude<T, { setting: string }>;
  /** Have the frames around `time` read, for a layer that reads them one at a time. */
  want(time: number): void;
  /** Whether a playing run may move on to `frame`: read, or never to be. With `ahead`, those read before the playhead comes to them too. */
  has(frame: number, ahead: boolean): boolean;
}
export const isReference = (value: unknown): value is { setting: string } => typeof (value as { setting?: unknown } | null)?.setting === "string";

/** Read a declared setting: from the feature that owns it, else as the layer carries it. */
function settled(description: LayerDescription, context: LayerContext): Settled {
  const settings = description.settings as { namespace: string; schema: any; values: Record<string, unknown> } | undefined;
  return value => {
    if (!isReference(value)) return value as any;
    return context.setting?.(settings?.namespace ?? "", value.setting) ?? settings?.values[value.setting] ?? settings?.schema.properties?.[value.setting]?.default;
  };
}

/** `before` is the layer this one replaces: where its data is the same its frames are kept, and an array of the same digest, or of the same key in the Source, stays the one it was. */
export async function bindLayer(description: LayerDescription, context: LayerContext, signal = new AbortController().signal,
  { before, arrived = () => {} }: { before?: BoundLayer; arrived?: () => void } = {}): Promise<BoundLayer> {
  const { time, window } = description, value = settled(description, context);
  if (time.mode === "perFrame" && Boolean(time.frames) === Boolean(time.data)) refuse("time", "frames, a payload a frame, or data, whose arrays hold every frame", time.frames ? "both" : "neither");
  if (window?.mode === "absolute" && value(window.start) > value(window.end)) refuse("window", "start <= end", `${value(window.start)} to ${value(window.end)}`);
  if (description.settings) checkSettings(description.settings, context.reservedSettings ?? []);
  const kept = before && before.description.time === time && before.description.resources === description.resources ? before : undefined;
  const byFrame = isFramed(time) ? framedNames(time.data) : new Set<string>();
  const held = kept?.resources ?? await resources(description.resources as Record<string, Resource> | undefined, byFrame, context, signal, before);
  if (description.charts) checkCharts(description.charts, held, context.frames);
  const read = payloadReader(held, context, value);
  read.references(description);
  let frames: (BoundFrame | null)[], want = (_time: number) => {}, has = (_frame: number, _ahead: boolean) => true;
  const framed = isFramed(time);
  if (kept) ({ frames, want, has } = kept);
  else if (framed) {
    const reader = payloadAt(time.data, columnReader(description.resources as Record<string, Resource> | undefined, held, context));
    const feed = new FrameFeed<BoundFrame>(context.frames, (frame, stop) => once(reader(frame, stop), payload => read.frame(payload, "time.data")), signal, arrived, context.failed);
    frames = feed.frames; want = at => feed.want(at); has = (frame, ahead) => feed.has(frame, ahead);
    // The first frame answers for the shape of all: a description no frame of which can be read is refused here.
    frames[0] = await feed.read(0);
  } else {
    const payloads = time.mode === "static" ? [time.data] : time.frames!;
    if (time.mode !== "static" && payloads.length !== context.frames) refuse("time.frames", `${context.frames} chronological entries`, payloads.length);
    frames = payloads.map((payload, index) => payload && read.frame(payload, time.mode === "static" ? "time.data" : `time.frames.${index}`));
    if (time.mode === "series") linked(frames);
  }
  signal.throwIfAborted();
  const bound = { description, resources: held, frames, framed, value, want, has };
  replacing(bound, before);
  return bound;
}

async function resources(declared: Record<string, Resource> | undefined, framed: ReadonlySet<string>, context: LayerContext, signal: AbortSignal, before?: BoundLayer): Promise<Map<string, Numeric>> {
  const held = new Map<string, Numeric>(), earlier = before?.description.resources as Record<string, Resource> | undefined;
  for (const [id, resource] of Object.entries(declared ?? {})) {
    if (framed.has(id) && resource.encoding === "source") continue;
    const same = earlier?.[id] && (earlier[id] === resource || earlier[id].dtype === resource.dtype && String(earlier[id].shape) === String(resource.shape) &&
      (resource.sha256 ? earlier[id].sha256 === resource.sha256 : resource.encoding === "source" && earlier[id].encoding === "source" && earlier[id].key === resource.key));
    held.set(id, same && before!.resources.get(id) || await resourceArray(resource, context.source, signal, `resources.${id}`));
  }
  return held;
}

/** Check a series' identities, and give each item the id its explicit parents allow it. */
function linked(frames: (BoundFrame | null)[]): void {
  const used = new Set<string>();
  frames.forEach((frame, index) => {
    if (!frame) return;
    const { primitives } = frame, previous = index ? frames[index - 1]?.primitives : [];
    for (const p of primitives) {
      const path = `time.frames.${index}.${p.id}`;
      if (new Set(p.parents).size !== p.parents.length || (!index && p.parents.length)) refuse(`${path}.parents`, "unique parents in the preceding chronological frame");
      if (previous && p.parents.some((id: string) => !previous.some(v => v.id === id))) refuse(`${path}.parents`, "ids in the preceding chronological frame");
      const siblings = primitives.filter(q => q.parents.includes(p.parents[0]));
      const continues = p.parents.length === 1 && siblings.length === 1;
      if (continues && p.id !== p.parents[0]) refuse(`${path}.id`, "the parent's id for a continuation");
      if (!continues && used.has(p.id)) refuse(`${path}.id`, "a fresh identity for births, splits and merges");
    }
    primitives.forEach(p => used.add(p.id));
  });
  for (let i = 1; i < frames.length; i++) {
    const previous = frames[i - 1], next = frames[i]; if (!previous || !next) continue;
    const joined = correspondence(previous.primitives.map(p => ({ id: p.id, parents: p.parents, position: [0, 0, 0] as Vec3 })),
      next.primitives.map(p => ({ ...p, position: [0, 0, 0] as Vec3 })), { distanceLimit: 0,
        rule: () => next.primitives.flatMap(p => p.parents.map((id: string) => [id, p.id] as const)) });
    next.primitives = joined.map(({ position: _position, ...p }) => p);
  }
}
export function checkLayerId(id: string): void { if (!IdSchema.safeParse(id).success) refuse("id", "a layer's name of letters, digits and _ . : -, beginning with a letter or a digit", JSON.stringify(id)); }
