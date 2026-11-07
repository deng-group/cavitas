
import type { CavityDocument, CavityOverride, SceneDocument, Settings, Vec3 } from "../types";

import { vivid } from "../lib/color";

import { PROFILE } from "./gl/imposters";

import { Marker, cavityStyle, admitsProbe } from "./shapes";

/**
 * One sphere a marker is drawn as: the fill, or the rim standing past it.
 *
 * Both are spheres at the same centre and that is the whole of the border
 * treatment — no second geometry, no outline pass. The rim is wider and drawn
 * from its back faces only, so wherever the fill in front of it reaches, the
 * fill's nearer surface wins the depth test and the rim is culled; what
 * survives is the ring standing past the fill's silhouette.
 */
export interface Shell {
  center: Vec3;
  radius: number;
  color: string;
  opacity: number;
  /** A rim is the far surface of a wider sphere, and is drawn unlit. */
  rim: boolean;
  /** Which `PROFILE` the disc is painted with: a flat wash, a Gaussian, a
   * hairline, or a flat wash with grain in it. */
  profile: number;
  /**
   * A mask paints nothing and writes depth over the marker's dense middle.
   *
   * It is what a void in front does to a void behind: the border at the back
   * is not drawn through the one at the front, which is how a lattice of
   * markers stays countable instead of becoming a pile of rings. Its radius is
   * short of the marker's own, so a marker deletes what is behind its middle
   * and lets the faint outskirts of its neighbour through.
   */
  mask: boolean;
}

/**
 * The spheres one cavity's copies are drawn as, in the order they are drawn.
 *
 * Two rules here are the ones a port is most likely to lose, so they are stated
 * rather than left to the drawing code.
 *
 * **A rim exists only while the fill in front of it is priming depth.** Blended,
 * nothing culls those back faces: the rim floods the whole marker instead of
 * tracing it, which is a worse answer than leaving it out. The panel says so
 * where the rim is set.
 *
 * **Rim mode keeps a zero-opacity fill as a depth mask.** It is what makes a
 * pure rim trace the silhouette instead of flooding the disc. Without an
 * outline, a fill at no opacity is geometry nobody can see and is not drawn.
 */
/**
 * The share of a marker's radius that hides the marker behind it.
 *
 * The whole of it, and that is the point: the edge of what a marker deletes has
 * to be an edge somebody can see, which is its own border. Short of 1 the cut
 * lands out in the faded part of the disc, where there is nothing drawn to
 * explain it, and a void behind appears to have been sliced by nothing at all.
 */
export const MASK_OF_MARKER = 1;

/** The disc each style paints its fill with. */
export const FILL_PROFILE: Record<string, number> = {
  blur: PROFILE.gauss,
  acrylic: PROFILE.acrylic,
  solid: PROFILE.legacy,
};

export function markerShells(markers: readonly Marker[], settings: Settings): Shell[] {
  const shells: Shell[] = [];
  for (const marker of markers) {
    const { cavity, center, color, opacity } = marker;
    if (cavity.radius <= 0) continue;
    const solid = settings.cavityStyle === "solid";
    // Blur alone lets one void stand in front of another without deleting it:
    // its wash has faded to nothing by its own edge, so a mask drawn at that
    // edge cuts the marker behind along a line with nothing on it to explain
    // the cut. An even wash has an edge you can see, and can hide behind it.
    // The setting overrules that either way; null is leaving it to the style.
    const masks = settings.cavityHidesBehind ?? settings.cavityStyle !== "blur";
    const bordered = settings.cavityBorderMode === "rim" && marker.borderOpacity > 0;

    // Where a marker hides the marker behind it, it is this shell that does it
    // and never the fill: a fill that wrote its own depth painted twice where two
    // copies of one cavity overlap and once outside that, and the circle where
    // two equal spheres meet projects as a straight line -- the cut straight
    // across the picture.
    if (masks) {
      shells.push({
        center,
        radius: cavity.radius * MASK_OF_MARKER,
        color,
        opacity: 0,
        rim: false,
        profile: PROFILE.legacy,
        mask: true,
      });
    }

    if (opacity > 0) {
      shells.push({
        center,
        radius: cavity.radius,
        // Solid paints over the structure rather than through it, and the
        // palette is fitted for a quarter-strength wash: at full coverage that
        // same colour is a lid on the picture, so it is taken up to a light
        // vivid version of itself.
        color: solid ? vivid(color) : color,
        opacity,
        rim: false,
        profile: FILL_PROFILE[settings.cavityStyle] ?? PROFILE.gauss,
        mask: false,
      });
    }

    // The border is a hairline at the marker's own silhouette, in the marker's
    // own colour: it says where the void ends and says nothing else, so it
    // needs no second sphere, no width and no shade of its own.
    if (bordered) {
      shells.push({
        center,
        radius: cavity.radius,
        color,
        opacity: Math.min(1, Math.max(0, marker.borderOpacity)),
        rim: true,
        profile: PROFILE.line,
        mask: false,
      });
    }
  }
  return shells;
}

/**
 * Everything one cavity's markers are drawn from, as one comparable string.
 *
 * Redrawing a marker means rebuilding its geometry and re-rasterising its badge,
 * which is what made dragging a colour or an opacity slider stutter: every
 * cavity in the scene was thrown away and rebuilt on every frame of the drag.
 * Comparing this key cavity by cavity leaves the ones that did not change
 * standing, so a per-cavity edit costs one cavity.
 */
export function cavityKey(
  cavity: CavityDocument,
  document: SceneDocument,
  settings: Settings,
  override: CavityOverride | undefined,
  blend: boolean,
  cellsKey: string,
): string {
  return JSON.stringify([
    cavity.index,
    override ?? null,
    cavityStyle(cavity, document, settings, override).color,
    // Whether the size filter admits it, rather than where the slider is: a
    // drag that crosses no cavity's radius rebuilds nothing.
    admitsProbe(cavity, settings),
    // The palette filter is part of what a marker is drawn in, so a drag on the
    // Colour slider has to reach the markers as it reaches the atoms. Left out,
    // every cavity would keep the colour it was first built with.
    settings.saturation,
    settings.cavityStyle,
    settings.cavityMode,
    settings.cavityHidesBehind,
    settings.cavityOpacity,
    settings.cavityBorderMode,
    settings.cavityBorderWidth,
    settings.cavityBorderOpacity,
    blend,
    settings.labelCavities,
    settings.cavityLabelOpacity,
    settings.labelsInFront,
    settings.labelPeriodicCavities,
    settings.showPeriodicCavities,
    settings.showBoundaryCavityImages,
    settings.periodicCavityOpacity,
    settings.periodicCavityBorderWidth,
    settings.periodicCavityBorderOpacity,
    settings.periodicOpacity,
    cellsKey,
  ]);
}