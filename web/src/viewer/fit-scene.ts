import type { CavityOverride, Cell, SceneDocument, Settings } from "../types";
import { sitesOf } from "../document/sites";
import { envelopeOf } from "../document/context";
import { drawStyleFor } from "../lib/draw-style";
import { atomRadius, type DrawnGroup } from "./drawn";
import { drawnMarkers } from "./shapes";
import { measureFit, type FitSummary } from "./gl/viewer-fit";

/** Exact initial framing measured beside the opening scene, before it reaches the page. */
export function initialFit(document: SceneDocument, settings: Settings, groups: readonly DrawnGroup[], cells: Cell[], centralOnly: boolean): FitSummary | null {
  const sites = sitesOf(document);
  const context = document.periodicContext && envelopeOf(document.periodicContext);
  const markers = centralOnly ? [] : [...drawnMarkers(document, settings, {} as Record<string, CavityOverride>, cells),
    ...(document.shapes ?? []).map(({ center, radius }) => ({ center, radius }))];
  const framed = groups.filter((group) => !centralOnly || group.central || group.context);
  if (!markers.length && !framed.some((group) => group.entries.length)) return null;
  return measureFit((take) => {
    for (const group of framed) {
      const { radii, scale, stick } = drawStyleFor(settings, document, group);
      const radiusOf = new Map<string, number>();
      for (const entry of group.entries) {
        const { site, offset } = entry;
        const symbol = sites.symbol(site);
        let radius = radiusOf.get(symbol);
        if (radius === undefined) radiusOf.set(symbol, radius = atomRadius(symbol, radii, scale, stick));
        const low = context ? context.low(site) : sites.cartesian(site);
        const high = context ? context.high(site) : low;
        // Degenerate envelope axes repeat the same corner. Keep bit-distinct bounds (including signed zero)
        // and visit each distinct corner in the original order; min/max and maximum reach are unchanged.
        const mask = !context ? 0 : (Object.is(low[0], high[0]) ? 0 : 1) | (Object.is(low[1], high[1]) ? 0 : 2) |
          (Object.is(low[2], high[2]) ? 0 : 4);
        for (let corner = 0;; corner = (corner - mask) & mask) {
          take((corner & 1 ? high : low)[0] + offset[0], (corner & 2 ? high : low)[1] + offset[1],
            (corner & 4 ? high : low)[2] + offset[2], radius);
          if (corner === mask) break;
        }
      }
    }
    for (const marker of markers) take(marker.center[0], marker.center[1], marker.center[2], marker.radius);
  });
}
