import type { SceneDocument, Settings } from "../types";
import type { DrawnScene } from "./gl/scene";
import type { Viewer } from "./gl/viewer";
import type { CavityLayer } from "./gl/cavity-layer";
import { paneSlot, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { copyOpacity } from "../lib/draw-style";
import { groupOpacity } from "./drawn";
import { dimRegions } from "./region-stage";

/**
 * How far in a pass loop has the guests and the cavity display (`state/pass-loop.ts`): 1 outside a pass's fades.
 * A factor on what the settings draw, never a setting itself, so the panel's sliders stay where they were set.
 */
const faded = paneSlot(() => ({ value: 1 }));

export function passFade(runtime?: Runtime): number {
  return faded(runtime).value;
}

/**
 * Every group's alpha and edge alpha as the settings draw them, the guests' times `fade`. The one writer of both,
 * for the opacity effect and for a pass's fade alike.
 */
export function writeOpacities(scene: DrawnScene, settings: Settings, document: SceneDocument, fade: number): void {
  for (const group of scene.groups) {
    const own = group.guest ? fade : 1;
    scene.opacity(group.key, groupOpacity(settings, document, group) * own);
    // The edge's own strength, faded only by the cell its guest stands in and by a pass's fade.
    // Deliberately not by `guestOpacity`: the case the edge exists for is a guest turned down so the walls show
    // through it, and an edge that faded with it would go at exactly the setting that needs it.
    //
    // A part carries its own opacity in its own spec, so all this owes such a group is the periodic fade -- the
    // same fade, so a named part in a neighbouring cell recedes with the lattice exactly as a guest does.
    const periodic = copyOpacity(settings, document, group);
    scene.edgeOpacity(group.key, (group.part === undefined ? settings.guestEdgeOpacity * periodic : periodic) * own);
  }
}

/**
 * Fade the guests, their edges and the cavity display to `value` together, in the viewer `viewer` draws through.
 * Says whether anything changed, so the caller draws again only then.
 */
export function showPassFade(
  runtime: Runtime,
  viewer: Viewer | null,
  scene: DrawnScene | null,
  cavities: CavityLayer | null,
  value: number,
): boolean {
  const fade = Math.max(0, Math.min(1, value));
  if (faded(runtime).value === fade) return false;
  faded(runtime).value = fade;
  if (!viewer) return true;
  if (scene) {
    const { settings, document } = useScene.of(runtime).getState();
    writeOpacities(scene, settings, document, fade);
  }
  dimRegions(viewer, fade);
  cavities?.dim(fade);
  return true;
}
