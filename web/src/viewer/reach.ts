/**
 * How far the drawn structure reaches towards the camera from the rotation centre, surfaces included: what the
 * camera may come no nearer than (`spec/rendering/zoom.md`).
 */
import { isTable, sitesOf } from "../document/sites";
import { drawStyleFor } from "../lib/draw-style";
import type { SceneDocument, Settings } from "../types";
import { atomRadius, type DrawnGroup } from "./drawn";
import type { Reach } from "./fog";

/** The front of the drawn surfaces: the frontmost atom centre and the largest drawn radius; null with nothing drawn. */
export function frontOf(measured: Reach | null, largest: number): number | null {
  return measured && Number.isFinite(measured.front) ? measured.front + largest : null;
}

const elementsOf = new WeakMap<object, string[]>();
const largestOf = new WeakMap<readonly DrawnGroup[], { settings: Settings; document: SceneDocument; largest: number }>();

/** The largest radius any element of the scene is drawn at, under any group's style. */
export function largestRadius(groups: readonly DrawnGroup[], settings: Settings, document: SceneDocument): number {
  const known = largestOf.get(groups);
  if (known && known.settings === settings && known.document === document) return known.largest;
  let elements = elementsOf.get(document.sites);
  if (!elements) {
    const sites = document.sites;
    if (isTable(sites)) {
      const used = new Uint8Array(sites.symbols.length);
      for (let at = 0; at < sites.symbolOf.length; at++) used[sites.symbolOf[at]] = 1;
      elements = sites.symbols.filter((_, at) => used[at]);
    } else elements = [...new Set(sitesOf(document).symbols())];
    elementsOf.set(sites, elements);
  }
  let largest = 0;
  for (const group of groups) {
    const { radii, scale, stick } = drawStyleFor(settings, document, group);
    for (const symbol of elements) largest = Math.max(largest, atomRadius(symbol, radii, scale, stick));
  }
  largestOf.set(groups, { settings, document, largest });
  return largest;
}
