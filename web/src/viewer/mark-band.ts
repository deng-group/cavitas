/** A run's marks as the tracked-marker service takes them: each frame's, matched to the frame before by the links the layer gives. */
import { correspondence } from "../engine/correspondence";
import type { PreparedMarker } from "../engine/marker-types";
import type { Mark, MarkSeries } from "../engine/scene-layers";
import { TrackedMarkers } from "../engine/tracked-markers";
import type { SceneDocument } from "../types";

export class MarkBand {
  readonly engine: TrackedMarkers<Mark>;
  private readonly names = new Map<string, string>();

  constructor(series: MarkSeries, lattice: SceneDocument["lattice"], followed = true) {
    const cache = new Map<number, PreparedMarker<Mark>[]>(), used = new Set<string>();
    const frame = (index: number): PreparedMarker<Mark>[] => {
      if (index < 0 || index >= series.count) return [];
      const known = cache.get(index);
      if (known) return known;
      const previous = index > 0 ? frame(index - 1) : [];
      const raw = series.frame(index).map((mark) => ({
        id: mark.name, parents: [] as string[], anchor: { cartesian: mark.center },
        center: mark.center, position: mark.center, radius: mark.radius,
        labelPosition: mark.badgeAt ?? mark.center, images: mark.images, payload: mark,
      }));
      const before = new Map(previous.map((item) => [item.payload.name, item.id]));
      const pairs = index > 0 ? series.links(index - 1, previous.map((item) => item.payload), raw.map((item) => item.payload)) : [];
      const matched = correspondence(previous.map((item) => ({ ...item, position: item.center })), raw, {
        distanceLimit: 0, usedIds: used,
        rule: () => pairs.flatMap(([parent, child]) => parent !== null && child !== null ? [[before.get(parent)!, child] as const] : []),
      });
      for (const item of matched) { used.add(item.id); this.names.set(item.id, item.payload.name); }
      cache.set(index, matched);
      return matched;
    };
    this.engine = new TrackedMarkers({ count: series.count, followed, lattice, frame,
      links: (first) => {
        const before = this.engine.elements(first), after = this.engine.elements(first + 1);
        const old = new Map(before.map((item) => [item.payload.name, item.id])), next = new Map(after.map((item) => [item.payload.name, item.id]));
        return series.links(first, before.map((item) => item.payload), after.map((item) => item.payload))
          .map(([parent, child]) => [parent === null ? null : old.get(parent)!, child === null ? null : next.get(child)!] as const);
      },
    });
  }

  /** The mark an engine id stands for. */
  nameOf(id: string): string { return this.names.get(id) ?? id; }
  marks(frame: number): Mark[] { return this.engine.elements(frame).map((item) => item.payload); }
}
