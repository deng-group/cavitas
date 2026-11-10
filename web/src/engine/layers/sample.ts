/** Display-time sampling. Explicit chronological links follow engine/correspondence.ts. */
import { resolveAnchor, type AnchorFrame } from "../marker-types";
import type { Vec3 } from "../../types";
import type { BoundLayer, BoundFrame } from "./binding";

export interface SampledPrimitive { primitive: any; opacity: number; points: Record<string, Vec3[]> }
import { tracks, pointKeys } from "./tracks";
export function sampleLayer(layer: BoundLayer, time: number, frame: AnchorFrame, damping = 0): SampledPrimitive[] | null {
  const d = layer.description;
  if (d.visible === false || d.window?.mode === "absolute" && (time < d.window.start || time > d.window.end)) return [];
  const index = d.time.mode === "static" ? 0 : Math.max(0, Math.min(layer.frames.length - 1, Math.floor(time)));
  const next = Math.min(layer.frames.length - 1, index + 1), phase = d.time.mode === "static" ? 0 : time - index;
  const prepared = tracks(layer, damping), a = prepared.frames[index], b = prepared.frames[next];
  if (!a || phase > 0 && !b) return null;
  const placed = (p: any, source = a): Record<string, Vec3[]> => {
    const out: Record<string, Vec3[]> = {};
    for (const key of pointKeys) if (p[key]) out[key] = p[key].map((v: any) => resolveAnchor(v, frame));
    if (p.corner) out.corner = [resolveAnchor(p.corner, frame)];
    if (p.center) out.center = [resolveAnchor(p.center, frame)];
    if (p.primitive === "labels") out.entries = p.entries.map((entry:any) => {
      if (!entry.at.element) return resolveAnchor(entry.at, frame);
      const target = source!.primitives.find(v=>v.id===entry.at.element), at = placed(target, source);
      return Object.values(at)[0][entry.at.point];
    });
    return out;
  };
  const emit = (input: any, opacity: number, other?: any, mix = 0): SampledPrimitive => {
    let p = input;
    const points = placed(p);
    if (other) {
      const target = placed(other, b!);
      for (const key in points) if (target[key]?.length === points[key].length) points[key] = points[key].map((v, i) => v.map((x, axis) => x + mix * (target[key][i][axis] - x)) as Vec3);
      p = { ...p };
      for (const key of ["radius", "width", "headLength", "headRadius", "size"]) if (typeof p[key] === "number" && typeof other[key] === "number") p[key] += mix * (other[key] - p[key]);
      if (typeof p.radii === "number" && typeof other.radii === "number") p.radii += mix * (other.radii - p.radii);
      else if (p.radii && other.radii?.length === p.radii.length) p.radii = Array.from(p.radii as ArrayLike<number>, (v, i) => v + mix * (other.radii[i] - v));
      if (p.paint && other.paint) p.paint = { ...p.paint, values: Array.from(p.paint.values as ArrayLike<number>, (v, i) => v + mix * (other.paint.values[i] - v)) };
      if (p.style || other.style) p.style = { ...p.style, opacity: (p.style?.opacity ?? 1) + mix * ((other.style?.opacity ?? 1) - (p.style?.opacity ?? 1)) };
      if (p.primitive === "field-surface") p.fieldBlend = { field: other.field, mix };
    }
    if (p.primitive === "tube" && p.sampleFrames && d.window) {
      const window = d.window, low = window.mode === "absolute" ? window.start : window.before === null ? -Infinity : time - window.before;
      const high = window.mode === "absolute" ? window.end : window.after === null ? Infinity : time + window.after;
      const clipped: Vec3[] = [], colors: number[] = [], samples = p.sampleFrames;
      for (let i = 0; i + 1 < samples.length; i++) {
        const start = Math.max(low, samples[i]), end = Math.min(high, samples[i + 1]);
        if (start > end) continue;
        const at = (t: number) => points.points[i].map((v, axis) => v + (points.points[i + 1][axis] - v) * (t - samples[i]) / (samples[i + 1] - samples[i])) as Vec3;
        const value = (t:number) => p.paint.values[i] + (p.paint.values[i+1]-p.paint.values[i])*(t-samples[i])/(samples[i+1]-samples[i]);
        if (!clipped.length) { clipped.push(at(start)); if(p.paint)colors.push(value(start)); }
        clipped.push(at(end)); if(p.paint)colors.push(value(end));
      }
      points.points = clipped; if(p.paint)p={...p,paint:{...p.paint,values:colors}};
    }
    return { primitive: p, opacity, points };
  };
  if (!phase || index === next) return a.primitives.map(p => emit(p, 1));
  const before = new Map(a.primitives.map(p => [p.id, p])), after = new Map(b!.primitives.map(p => [p.id, p]));
  const output: SampledPrimitive[] = [], place = { centre: [0,0,0] as Vec3, radius: 1, strength: 1 };
  for (const slot of prepared.markers.step(index)) {
    prepared.markers.place(slot, phase, place);
    const p = slot.shape.payload;
    if (slot.strength === "whole") output.push(emit(before.get(p.id), 1, after.get(p.id), phase));
    else {
      const own = slot.strength === "leaves" ? before : after, opposite = slot.strength === "leaves" ? after : before;
      const links = d.time.mode === "series" ? slot.strength === "leaves" ? b!.primitives.filter(q => q.parents.includes(p.id)) : p.parents.map((id:string)=>opposite.get(id)).filter(Boolean) : [];
      const item = emit(own.get(p.id), place.strength);
      // Preserve each event's full geometry while its centre travels to the linked mean.
      const mean = (points:Record<string,Vec3[]>) => { const all=Object.values(points).flat(); return all.length ? [0,1,2].map(axis=>all.reduce((sum,v)=>sum+v[axis],0)/all.length) as Vec3 : null; };
      const center = mean(item.points), targets = links.map((q:any)=>mean(placed(q))).filter(Boolean) as Vec3[];
      if(center && targets.length) {
        const amount = slot.strength === "leaves" ? phase : 1-phase;
        const shift = center.map((v,axis)=>amount*(targets.reduce((sum,q)=>sum+q[axis],0)/targets.length-v));
        for(const key in item.points) item.points[key]=item.points[key].map(v=>v.map((x,axis)=>x+shift[axis]) as Vec3);
      }
      output.push(item);
    }
  }
  return output;
}
export function frameAt(layer: BoundLayer, time: number): BoundFrame | null {
  return layer.frames[layer.description.time.mode === "static" ? 0 : Math.max(0, Math.min(layer.frames.length - 1, Math.floor(time)))];
}
