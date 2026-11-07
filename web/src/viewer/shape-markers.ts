
import type { CavityDocument, CavityOverride, Cell, SceneDocument, Settings, Vec3 } from "../types";
import { cellKey } from "../lib/cells";
import { muted } from "../lib/color";
import { cavityPaint } from "./cavity-paint";

import { add, cellOffset } from "../lib/math";

import { isRecentred, recentredMarker } from "./origin";

/** A cavity marker and where it belongs: one sphere, one rim, one label. */
export interface Marker {
  cavity: CavityDocument;
  center: Vec3;
  opacity: number;
  color: string;
  labelled: boolean;
  /** The border's own opacity, once the copy's own fading is taken into account. */
  borderOpacity: number;
  /** How wide the rim standing past this copy's fill is drawn. */
  borderWidth: number;
  /** In region mode, the footprint of the piece this badge names. */
  area?: { radius: number; points: Vec3[] };
}

export interface CavityStyle {
  color: string;
  opacity: number;
  hidden: boolean;
}

/** The colour and opacity one cavity ends up with, after its own overrides. */
export function cavityStyle(
  cavity: CavityDocument,
  document: SceneDocument,
  settings: Settings,
  override: CavityOverride | undefined,
): CavityStyle {
  return {
    color: override?.color ?? cavityPaint(document, settings).colorOf(cavity),
    opacity: override?.opacity ?? settings.cavityOpacity,
    hidden: override?.hidden ?? false,
  };
}

/**
 * Whether one cavity clears the size filter the panel is set to.
 *
 * A free radius is the radius of the largest sphere that sits at the cavity
 * centre without crossing any van der Waals surface, so a floor on it is the
 * probe that has to fit. The search applies the same test with its own
 * `min_radius`, and applies it before it merges candidates by separation and
 * in order of decreasing radius -- which is why reading it off here, over an
 * answer already computed, shows exactly the cavities a search at this floor
 * would have reported, with each one keeping the label it was given.
 */
export function admitsProbe(cavity: CavityDocument, settings: Settings): boolean {
  return cavity.radius >= settings.cavityProbeRadius;
}

/**
 * The cavities a scene draws and lists, once both filters have been over them.
 *
 * The floor and the count are one question asked two ways -- "which of these is
 * big enough" and "which are the biggest few" -- so they compose rather than
 * override: the count is taken over what cleared the floor. What survives keeps
 * the order it arrived in, because that order is the labelling, and a list that
 * resorted itself by size would rename nothing and look renamed.
 *
 * This is the whole filter, and it is what the picture is drawn from as well as
 * what the panel counts: `drawnMarkers` and the GL builder both walk what this
 * returns. The floor alone can be asked of a single cavity, and `markersFor`
 * asks it -- but the count cannot, because "the biggest few" is a fact about
 * the set. That is why the count is applied where the set is in hand, and why
 * asking the floor twice is the cheaper half of keeping one answer.
 */
export function admitted(cavities: CavityDocument[], settings: Settings): CavityDocument[] {
  // One cavity, one mark: a cavity holding several maxima is drawn and listed as its largest.
  const passed = cavities.filter((cavity) => cavity.lead !== false && admitsProbe(cavity, settings));
  const keep = Math.floor(settings.cavityTopK);
  // A count that is not a number is not a count. `Math.floor(undefined)` is NaN
  // and NaN is neither `<= 0` nor `>= passed.length`, so without this the two
  // guards below both fall through and the slice keeps nothing -- a filter that
  // answers "no cavities" to a question nobody asked. It is the safe reading
  // that has to be the cheap one: "no count" and "a count I cannot read" both
  // mean keep everything, never keep nothing.
  if (!Number.isFinite(keep) || keep <= 0 || keep >= passed.length) return passed;
  const largest = new Set([...passed].sort((a, b) => b.radius - a.radius).slice(0, keep));
  return passed.filter((cavity) => largest.has(cavity));
}

/**
 * The colour a marker is drawn in, once the palette filter has been over it.
 *
 * The filter used to stop at the element table, on the grounds that a cavity's
 * colour was chosen rather than looked up. That reading does not survive the
 * palette being anchored on the molecules: the cavity colours are the Jmol hues
 * now, fitted darker, so a scene with the atoms greyed and the markers still in
 * full colour is a scene whose one Colour control reaches half of what it draws.
 * It is a viewing filter, like the shading beside it, and it reaches everything.
 *
 * An override goes through it too. A colour picked by hand is still a colour in
 * the picture, and a filter that skipped it would leave a set cavity shouting
 * over a grey scene — which is the state somebody drags the slider to leave.
 */
export function markerColor(color: string, settings: Settings): string {
  return muted(color, settings.saturation);
}

/**
 * The copies of one cavity, in the order they are drawn.
 *
 * A copy across a cell face is the same marker spilling over the face it sits
 * on, so it keeps the cavity's own strength. A copy in a neighbouring cell is
 * context, and fades with the cell it stands in unless the panel pins it.
 *
 * The floor is asked here because one cavity can answer it. The count is not:
 * callers hand this the cavities `admitted` kept, which is where a question
 * about the largest few can be answered at all.
 */
export function markersFor(
  cavity: CavityDocument,
  document: SceneDocument,
  settings: Settings,
  override: CavityOverride | undefined,
  cells: Cell[],
): Marker[] {
  // In channel mode a cavity is the space a solid leaves empty, not a mark of its own: no sphere and no badge.
  if (settings.cavityMode === "channels") return [];
  // In region mode the region is the mark; the sphere stays only to carry the cavity's badge.
  // A region is drawn once, in the cell, so its badge is too: no copy across a face or in a neighbouring cell.
  if (settings.cavityMode === "regions") {
    settings = { ...settings, cavityOpacity: 0, cavityBorderOpacity: 0, showBoundaryCavityImages: false,
      showPeriodicCavities: false };
  }
  const style = cavityStyle(cavity, document, settings, override);
  if (style.hidden || !admitsProbe(cavity, settings)) return [];
  const color = markerColor(style.color, settings);
  const drawn = new Set(cells.map((cell) => cellKey(cell.index)));
  const markers: Marker[] = [];
  if (settings.cavityMode === "regions" && cavity.segments?.length) {
    // Every piece of the region the cell box cuts it into carries the cavity's badge, with its footprint, so the
    // badges can show one name for each area the pieces cover on screen.
    return cavity.segments.map((center, at) => ({
      cavity, center: [...center] as Vec3, opacity: 0, color, labelled: true, borderOpacity: 0,
      borderWidth: settings.cavityBorderWidth, area: cavity.segmentAreas?.[at],
    }));
  }
  let base = add(cavity.cartesian as Vec3, cavity.planeOffset as Vec3);
  let boundaryImages = cavity.boundaryImages;
  if (isRecentred(settings)) {
    const moved = recentredMarker(base, cavity.radius, document, settings);
    base = add(base, moved.shift);
    boundaryImages = moved.boundaryImages;
  }
  // A whole-cell repeat carries a label only when it is asked for. Every repeat
  // of every cavity labelled at once stacks nine copies of eight names over the
  // same few pixels, and the result names nothing. A copy across a face is the
  // other case: it stands where no other copy does, so it is named like the
  // marker it completes.
  markers.push({
    cavity,
    center: base,
    opacity: style.opacity,
    color,
    labelled: true,
    borderOpacity: settings.cavityBorderOpacity,
    borderWidth: settings.cavityBorderWidth,
  });

  if (settings.showBoundaryCavityImages) {
    const occupiedCells = settings.showPeriodicCavities ? drawn : new Set(["0,0,0"]);
    for (const image of boundaryImages) {
      if (occupiedCells.has(cellKey(image))) continue;
      const offset = cellOffset(document.lattice.matrix, image as unknown as Vec3);
      markers.push({
        cavity,
        center: add(base, offset),
        opacity: style.opacity,
        color,
        labelled: true,
        borderOpacity: settings.cavityBorderOpacity,
        borderWidth: settings.cavityBorderWidth,
      });
    }
  }
  if (settings.showPeriodicCavities) {
    // A copy in a neighbouring cell fades on top of its own opacity by the same
    // factor that cell's framework does, so the surrounding lattice recedes as
    // one picture rather than as markers floating over a haze. The border
    // carries its own opacity, so it cannot simply follow the fill: scaling it
    // by the same factor the fill was faded by keeps the pair together, unless
    // the panel has pinned a border opacity of its own.
    const imageOpacity =
      settings.periodicCavityOpacity ?? style.opacity * settings.periodicOpacity;
    const fade = style.opacity > 0 ? imageOpacity / style.opacity : 0;
    const border = settings.periodicCavityBorderOpacity ?? settings.cavityBorderOpacity * fade;
    const width = settings.periodicCavityBorderWidth ?? settings.cavityBorderWidth;
    for (const cell of cells) {
      if (cell.central) continue;
      markers.push({
        cavity,
        center: add(base, cell.offset),
        opacity: imageOpacity,
        color,
        labelled: settings.labelPeriodicCavities,
        borderOpacity: border,
        borderWidth: width,
      });
    }
  }
  return markers;
}

/** One drawn cavity marker, as something other than the renderer can be told about it. */
export interface DrawnMarker {
  label: string;
  color: string;
  center: Vec3;
  opacity: number;
  /** The measured marker envelope; viewer-only border treatments do not change it. */
  radius: number;
}

/**
 * Every cavity marker the scene currently draws, wherever it draws it.
 *
 * Python writes the models this panel asks for, and a model is meant to be the
 * picture: which copies of a cavity are up, in what colour and at what strength,
 * is decided here and nowhere else. Reporting the drawn markers is therefore the
 * only way an exporter elsewhere can agree with the screen. See
 * `cavitas/studio/panel_export.py`.
 */
export function drawnMarkers(
  document: SceneDocument,
  settings: Settings,
  overrides: Record<string, CavityOverride>,
  cells: Cell[],
): DrawnMarker[] {
  if (!settings.showCavities) return [];
  const drawn: DrawnMarker[] = [];
  for (const cavity of admitted(document.cavities, settings)) {
    for (const marker of markersFor(cavity, document, settings, overrides[cavity.label], cells)) {
      if (cavity.radius <= 0) continue;
      drawn.push({
        label: cavity.label,
        color: marker.color,
        center: marker.center,
        opacity: marker.opacity,
        radius: cavity.radius,
      });
    }
  }
  return drawn;
}

/**
 * Whether the markers blend rather than hide one another.
 *
 * It is a question about the markers and about nothing else. A marker's depth
 * mask is drawn after the rest of the scene, so the only thing it can reach is
 * another marker: the coordination polyhedra and the lattice's own edges are
 * already on the card by then and stand whichever way this is set. See the
 * draw order in `gl/shapes.ts`, where the mask used to go in first and take
 * both of them with it.
 */
export function markersBlend(settings: Settings): boolean {
  return settings.cavityBlend;
}