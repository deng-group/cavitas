import { correspondence } from "../engine/correspondence";
import { TrackedMarkers, LINEAGE_TEXELS, BADGE_TEXEL, type BandSlot as EngineSlot } from "../engine/tracked-markers";
import type { PreparedMarker } from "../engine/marker-types";
import { cavitiesOnFrame, cavityTrack, pendingTrack } from "../state/cavity-track";
import { cavityLabelAnchor, withCavityLabelAnchor } from "../state/cavity-label-anchor";
import { DEFAULT_SETTINGS } from "../state/defaults";
import type { CavityDocument, SceneDocument } from "../types";
export { LINEAGE_TEXELS, BADGE_TEXEL };
export type { SlotPlace } from "../engine/tracked-markers";
export type BandSlot = Omit<EngineSlot<CavityDocument>, "shape"> & { shape: CavityDocument };

/** The scientific document adapter normalizes reference-directed source links to chronological parents. */
export class CavityBand {
  readonly engine: TrackedMarkers<CavityDocument>;
  constructor(document: SceneDocument, damping = DEFAULT_SETTINGS.smoothMotionDamping) {
    const track = cavityTrack(document);
    const count = document.frames?.count ?? track?.frames.length ?? 1;
    const cache = new Map<number, PreparedMarker<CavityDocument>[]>(), used = new Set<string>();
    const frame = (index: number): PreparedMarker<CavityDocument>[] => {
      if (index < 0 || index >= count) return [];
      const known = cache.get(index);
      if (known) return known;
      const previous = index > 0 ? frame(index - 1) : [];
      const raw = cavitiesOnFrame(document, index, damping).map(cavity => ({
        id: cavity.label, parents: [] as string[], anchor: { cartesian: cavity.cartesian },
        center: cavity.cartesian, position: cavity.cartesian, radius: cavity.radius,
        labelPosition: cavityLabelAnchor(cavity), images: cavity.boundaryImages, payload: cavity,
      }));
      const before = new Map(previous.map(item => [item.payload.label, item.id]));
      const pairs = index > 0 ? cavityLinks(document, index - 1, previous.map(item => item.payload), raw.map(item => item.payload)) : [];
      const matched = correspondence(previous.map(item => ({ ...item, position: item.center })), raw, {
        distanceLimit: 0, usedIds: used,
        rule: () => pairs.flatMap(([parent, child]) => parent !== null && child !== null
          ? [[before.get(parent)!, child] as const] : []),
      });
      for (const item of matched) { used.add(item.id); this.names.set(item.id, item.payload.label); }
      cache.set(index, matched);
      return matched;
    };
    this.engine = new TrackedMarkers({ count, followed: track !== null, lattice: document.lattice, frame,
      links: first => {
        const before = this.engine.elements(first), after = this.engine.elements(first + 1);
        const old = new Map(before.map(item => [item.payload.label, item.id]));
        const next = new Map(after.map(item => [item.payload.label, item.id]));
        return cavityLinks(document, first, before.map(item => item.payload), after.map(item => item.payload))
          .map(([parent, child]) => [parent === null ? null : old.get(parent)!, child === null ? null : next.get(child)!] as const);
      },
    });
  }
  private readonly names = new Map<string, string>();
  labelOf(id: string): string { return this.names.get(id) ?? id; }

  get followed() { return this.engine.followed; }
  cavities(frame: number) { return this.engine.elements(frame).map(item => item.payload); }
  still(frame: number): BandSlot[] { return this.engine.still(frame).map(slot => ({ ...slot, shape: slot.shape.payload })); }
  step(first: number): BandSlot[] { return this.engine.step(first).map(slot => ({ ...slot, shape: slot.shape.payload })); }
  between(from: number, to: number, phase: number) {
    const { slots, along } = this.engine.between(from, to, phase);
    return { slots: slots.map(slot => ({ ...slot, shape: slot.shape.payload })), along };
  }
  place(slot: BandSlot, along: number, into: import("../engine/tracked-markers").SlotPlace) {
    return this.engine.place(slot, along, into);
  }
  timeline(shown: (frame: number, label: string) => boolean = () => true) {
    const timeline = this.engine.timeline((frame, id) => shown(frame, this.labelOf(id)));
    return { ...timeline, shapes: new Map([...timeline.shapes].map(([key, item]) => [key, this.shape(item)])) };
  }
  private shape(item: PreparedMarker<CavityDocument>): CavityDocument {
    return withCavityLabelAnchor({ ...item.payload, cartesian: item.center, boundaryImages: item.images.map(image => [...image] as import("../types").CellIndex) }, item.labelPosition);
  }
}

/** Preserve the overlap answer and the reference-directed order; only its orientation is normalized. */
function cavityLinks(document: SceneDocument, first: number, before: CavityDocument[], after: CavityDocument[]): [string | null, string | null][] {
  const track = cavityTrack(document), pairs: [string | null, string | null][] = [];
  if (track && track.frames[first] && track.frames[first + 1]) {
    const later = first >= track.reference;
    const children = later ? track.frames[first + 1] : track.frames[first];
    const parents = new Set((later ? before : after).map(item => item.label));
    const own = new Set((later ? after : before).map(item => item.label));
    const named = new Set<string>();
    for (const child of children) {
      if (!own.has(child.label)) continue;
      // A carried cavity came from its own label: the region tracker writes it with no source at all, the sphere tracker with its label.
      const cameFrom = child.source.length ? child.source : child.event === "carried" ? [child.label] : [];
      const sources = cameFrom.filter(label => parents.has(label));
      if (!sources.length) pairs.push(later ? [null, child.label] : [child.label, null]);
      for (const parent of sources) {
        named.add(parent);
        pairs.push(later ? [parent, child.label] : [child.label, parent]);
      }
    }
    for (const parent of parents) if (!named.has(parent)) pairs.push(later ? [parent, null] : [null, parent]);
  } else if (pendingTrack(document) && first + 1 < (document.frames?.count ?? 0)) {
    const old = new Set(before.map(item => item.label)), next = new Set(after.map(item => item.label));
    for (const item of before) pairs.push([item.label, next.has(item.label) ? item.label : null]);
    for (const item of after) if (!old.has(item.label)) pairs.push([null, item.label]);
  }
  return pairs;
}
