/** What a layer draws at a moment of the run. Explicit chronological links follow engine/correspondence.ts. */
import type { AnchorFrame } from "../marker-types";
import type { Vec3 } from "../../types";
import type { BoundLayer, BoundFrame } from "./binding";
import { placeAt } from "./points";
import { pointColumns } from "./rows";
import { tracks } from "./tracks";

/** One shape as it stands: on its way to the next frame's, coming, going, or whole. */
export interface Part {
  primitive: any;
  /** The same shape in the next frame, and how much of the way there it is drawn. */
  next: any | null;
  across: number;
  opacity: number;
  /** The shapes a split or a merge links it to, and the share of the way to their middle it stands. */
  links: { towards: any[]; share: number } | null;
}
export interface TimeWindow { low: number; high: number }

/** Whether a layer draws at `time`, before its frames are asked for. */
export function showing(layer: BoundLayer, time: number): boolean {
  const { window } = layer.description;
  if (!layer.value(layer.description.visible ?? true)) return false;
  return window?.mode !== "absolute" || time >= layer.value(window.start) && time <= layer.value(window.end);
}
/** The stretch of the run a tube shows, or null where it shows all of itself. */
export function windowAt(layer: BoundLayer, time: number): TimeWindow | null {
  const { window } = layer.description;
  if (!window) return null;
  if (window.mode === "absolute") return { low: layer.value(window.start), high: layer.value(window.end) };
  return { low: window.before === null ? -Infinity : time - layer.value(window.before), high: window.after === null ? Infinity : time + layer.value(window.after) };
}
/** The frame at or before `time`, the one after it, and how far between them `time` is. */
export function framesAt(layer: BoundLayer, time: number): { index: number; next: number; phase: number } {
  if (layer.description.time.mode === "static") return { index: 0, next: 0, phase: 0 };
  const index = Math.max(0, Math.min(layer.frames.length - 1, Math.floor(time))), next = Math.min(layer.frames.length - 1, index + 1);
  return { index, next, phase: next === index ? 0 : time - index };
}
const drawnLast = new WeakMap<BoundLayer, number>(), replaced = new WeakMap<BoundLayer, BoundLayer>();
/** `layer` was set in place of `before`, which stands until it can be drawn. */
export function replacing(layer: BoundLayer, before: BoundLayer | undefined): void { if (before) replaced.set(layer, drawnLast.has(before) ? before : replaced.get(before) ?? before); }
/** Whether every frame a layer draws at `time` has been read. */
export function readAt(layer: BoundLayer, time: number): boolean {
  if (!showing(layer, time)) return true;
  const { index, next, phase } = framesAt(layer, time);
  return Boolean(layer.frames[index]) && (!phase || Boolean(layer.frames[next]));
}
/** The layer and the time to draw for `layer` at `time`: itself and now; while a frame it needs is read, as it was last drawn, or the layer it replaces; null where nothing was. */
export function standing(layer: BoundLayer, time: number): { layer: BoundLayer; time: number } | null {
  if (readAt(layer, time)) { drawnLast.set(layer, time); replaced.delete(layer); return { layer, time }; }
  const last = drawnLast.get(layer), before = replaced.get(layer);
  return last !== undefined && readAt(layer, last) ? { layer, time: last } : before ? standing(before, time) : null;
}
export const frameAt = (layer: BoundLayer, time: number): BoundFrame | null => layer.frames[framesAt(layer, time).index];

/** The parts to draw at `time`, or null while a frame they need is pending. */
export function sampleLayer(layer: BoundLayer, time: number, damping = 0): Part[] | null {
  if (!showing(layer, time)) return [];
  const { index, next, phase } = framesAt(layer, time);
  if (!readAt(layer, time)) return null;
  const prepared = tracks(layer, damping), here = prepared.frames[index]!;
  const whole = (primitive: any): Part => ({ primitive, next: null, across: 0, opacity: 1, links: null });
  if (!phase) return here.primitives.map(whole);
  const there = prepared.frames[next]!;
  if (!prepared.markers) return here.primitives.map((primitive, at) => ({ ...whole(primitive), next: there.primitives[at], across: phase }));
  const before = new Map(here.primitives.map(p => [p.id, p])), after = new Map(there.primitives.map(p => [p.id, p]));
  const place = { centre: [0, 0, 0] as Vec3, radius: 1, strength: 1 };
  return prepared.markers.step(index).map(slot => {
    prepared.markers!.place(slot, phase, place);
    const { id, parents = [] } = slot.shape.payload;
    if (slot.strength === "whole") return { ...whole(before.get(id)), next: after.get(id), across: phase };
    const leaves = slot.strength === "leaves", own = (leaves ? before : after).get(id);
    const linked = layer.description.time.mode !== "series" ? []
      : leaves ? there.primitives.filter(p => p.parents.includes(id)) : parents.map((parent: string) => before.get(parent)).filter(Boolean);
    return { ...whole(own), opacity: place.strength, links: linked.length ? { towards: linked, share: leaves ? phase : 1 - phase } : null };
  });
}

const mean = (places: readonly Vec3[]): Vec3 => [0, 1, 2].map(axis => places.reduce((sum, at) => sum + at[axis], 0) / places.length) as Vec3;
const placesOf = (primitive: any, frame: AnchorFrame): Vec3[] => pointColumns(primitive).flatMap(points =>
  Array.from({ length: points.count }, (_, index) => placeAt(points, index, frame)));
/** How far a shape standing at `own` is drawn from its place, `share` of the way to the mean of the shapes it is linked to. */
function towards(own: readonly Vec3[], linked: readonly Vec3[][], share: number): Vec3 {
  const ends = linked.filter(places => places.length).map(mean);
  if (!own.length || !ends.length) return [0, 0, 0];
  const from = mean(own), to = mean(ends);
  return from.map((value, axis) => share * (to[axis] - value)) as Vec3;
}
export const travelOf = ({ primitive, links }: Part, frame: AnchorFrame): Vec3 =>
  links ? towards(placesOf(primitive, frame), links.towards.map(linked => placesOf(linked, frame)), links.share) : [0, 0, 0];

/** Where each entry of a `labels` shape stands, in Å: at its own anchor, or at a point of the element it names. */
export function labelPlaces({ primitive, next, across, links }: Part, layer: BoundLayer, time: number, damping: number, frame: AnchorFrame): Vec3[] {
  const at = framesAt(layer, time), { frames } = tracks(layer, damping), here = frames[at.index]!, there = frames[at.next]!;
  const placed = (labels: any): Vec3[] => {
    const among = here.primitives.includes(labels) ? here : there;
    return labels.entries.map((entry: any, index: number) => entry.at.element === undefined ? placeAt(labels.anchors, index, frame)
      : placeAt(pointColumns(among.primitives.find(p => p.id === entry.at.element))[0], entry.at.point, frame));
  };
  const own = placed(primitive), later = next && placed(next), travel = links ? towards(own, links.towards.map(placed), links.share) : [0, 0, 0];
  return own.map((place, index) => place.map((value, axis) => value + travel[axis] + (later?.[index] ? across * (later[index][axis] - value) : 0)) as Vec3);
}
