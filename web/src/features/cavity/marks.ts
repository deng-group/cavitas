/** The cavities as marks: which of them are drawn, in what colour and at what strength, on every frame (`spec/rendering/cavities.md`). */
import type { Mark, MarkLook, MarkSeries, Marks, SceneInputs, SceneDocument, Settings } from "../../feature/public";
import { drawnColor, motionDamping } from "../../feature/public";
import type { CavityDocument, CavityOverride, CavityTrackDocument, Vec3 } from "./document";
import { cavityPaint } from "./paint";
import { cavitiesOnFrame, cavityTrack, labelAnchorOf, linksBetween, pendingTrack, standsFor } from "./track";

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

/** The colour a cavity is drawn in, once the scene's one Colour control has been over it. */
export const markerColor = drawnColor;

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
 * It is what the picture is drawn from as well as what the panel counts.
 */
export function admitted(cavities: readonly CavityDocument[], settings: Settings): CavityDocument[] {
  // One cavity, one mark: a cavity holding several maxima is drawn and listed as its largest.
  const passed = cavities.filter((cavity) => cavity.lead !== false && admitsProbe(cavity, settings));
  const keep = Math.floor(settings.cavityTopK);
  // A count that is not a number is not a count: "no count" and "a count I cannot read" both keep everything.
  if (!Number.isFinite(keep) || keep <= 0 || keep >= passed.length) return passed;
  const largest = new Set([...passed].sort((a, b) => b.radius - a.radius).slice(0, keep));
  return passed.filter((cavity) => largest.has(cavity));
}

export interface CavityMark extends Mark { cavity: CavityDocument }

const plain = new WeakMap<CavityDocument, CavityMark>(), pieced = new WeakMap<CavityDocument, CavityMark>();

/** One cavity as a mark. With `regions` every piece of the region the cell box cuts it into carries the badge, with its footprint, so the badges can show one name for each area the pieces cover on screen. */
function markOf(cavity: CavityDocument, regions: boolean): CavityMark {
  const known = regions && cavity.segments?.length ? pieced : plain;
  let mark = known.get(cavity);
  if (!mark) {
    const [x, y, z] = cavity.planeOffset ?? [0, 0, 0];
    const lifted = ([a, b, c]: Vec3): Vec3 => [a + x, b + y, c + z];
    mark = {
      name: cavity.label, center: lifted(cavity.cartesian), radius: cavity.radius, images: cavity.boundaryImages, badgeAt: lifted(labelAnchorOf(cavity)), cavity,
      ...(cavity.source ? { source: cavity.source } : {}),
      ...(known === pieced ? { pieces: cavity.segments!.map((at, piece) => ({ at, area: cavity.segmentAreas?.[piece] })) } : {}),
    };
    known.set(cavity, mark);
  }
  return mark;
}

const lists = new WeakMap<readonly CavityDocument[], [CavityMark[] | null, CavityMark[] | null]>();
/** One list of cavities as marks, the same list for the same cavities. */
function marksOf(cavities: readonly CavityDocument[], regions: boolean): CavityMark[] {
  let known = lists.get(cavities);
  if (!known) lists.set(cavities, (known = [null, null]));
  return (known[Number(regions)] ??= cavities.map((cavity) => markOf(cavity, regions)));
}

interface Followed { document: SceneDocument; damping: number; regions: boolean; series: MarkSeries<CavityMark> }
const followed = new WeakMap<CavityTrackDocument, Followed>();

/** The cavities of every frame, each frame's asked for once. */
function seriesOf(document: SceneDocument, damping: number, regions: boolean): MarkSeries<CavityMark> | null {
  const track = cavityTrack(document);
  if (!track) return null;
  const known = followed.get(track);
  if (known && known.damping === damping && known.regions === regions && known.document.cavities === document.cavities && known.document.lattice === document.lattice) return known.series;
  const frames = new Map<number, CavityMark[]>();
  const series: MarkSeries<CavityMark> = {
    of: track,
    count: document.frames?.count ?? track.frames.length,
    frame(index) {
      let marks = frames.get(index);
      if (!marks) frames.set(index, (marks = marksOf(cavitiesOnFrame(document, index, damping), regions)));
      return marks;
    },
    links: (first, before, after) => linksBetween(document, first, before.map(({ name }) => name), after.map(({ name }) => name)),
  };
  followed.set(track, { document, damping, regions, series });
  return series;
}

/** How every marker is drawn. In region mode the region is the mark: the sphere stays only to carry the badge, once, in the cell. */
function lookOf(settings: Settings, pending: boolean): MarkLook {
  const regions = settings.cavityMode === "regions";
  return {
    fill: settings.cavityStyle,
    hides: settings.cavityHidesBehind ?? settings.cavityStyle !== "blur",
    blend: settings.cavityBlend,
    border: settings.cavityBorderMode === "rim" ? { width: settings.cavityBorderWidth, opacity: regions ? 0 : settings.cavityBorderOpacity } : null,
    copies: {
      faces: settings.showBoundaryCavityImages && !regions,
      cells: settings.showPeriodicCavities && !regions,
      opacity: settings.periodicCavityOpacity,
      borderWidth: settings.periodicCavityBorderWidth,
      borderOpacity: settings.periodicCavityBorderOpacity,
    },
    // While frames are still being searched the cavities have no lasting names.
    badges: settings.labelCavities && !pending
      ? { opacity: settings.cavityLabelOpacity, inFront: settings.labelsInFront, cells: settings.labelPeriodicCavities } : null,
  };
}

/** The settings the marks are drawn from, as one comparable string: a change to any other leaves them the same marks. */
const readBy = (settings: Settings): string => JSON.stringify([
  settings.showCavities, settings.cavityMode, settings.cavityOpacity, settings.cavityProbeRadius, settings.cavityTopK, lookOf(settings, false), motionDamping(settings),
]);

/** The cavities of the scene as marks. In channel mode a cavity is the space a solid leaves empty, not a mark of its own: no sphere and no badge. */
export function cavityMarks({ document, settings, overrides }: SceneInputs): Marks<CavityMark> {
  const { cavityMode: mode, showCavities: visible } = settings;
  const regions = mode === "regions", pending = pendingTrack(document);
  const paints = cavityPaint(document, settings);
  // In region mode only a cavity's own opacity fills its sphere.
  const own = regions ? { ...settings, cavityOpacity: 0 } : settings;
  return {
    kind: "cavity",
    visible,
    still: marksOf(document.cavities, regions),
    series: seriesOf(document, motionDamping(settings), regions),
    standsFor: standsFor(document, cavityTrack(document) !== null),
    look: lookOf(settings, pending),
    shown(marks) {
      if (!visible) return [];
      const kept = new Set(admitted(marks.map(({ cavity }) => cavity), settings));
      return marks.filter(({ cavity }) => kept.has(cavity));
    },
    paint({ cavity }) {
      const { color, opacity, hidden } = cavityStyle(cavity, document, own, overrides[cavity.label]);
      return { color, opacity, ...(hidden || mode === "channels" || !admitsProbe(cavity, settings) ? { hidden: true } : {}), ...(cavity.label ? { badge: cavity.tag || cavity.label } : {}) };
    },
    text: document.cavityText?.map(({ labels, ...spec }) => ({ ...spec, ids: labels })),
    far: visible && mode === "spheres" ? document.cavities.map((cavity) => ({
      center: cavity.cartesian, radius: cavity.radius, color: paints.colorOf(cavity), opacity: Math.max(settings.cavityOpacity, 0.05),
      images: settings.showBoundaryCavityImages ? cavity.boundaryImages ?? [] : [],
    })) : [],
  };
}

/** What the marks are drawn from: the same parts, the same marks. */
export const marksReadFrom = ({ document, settings, overrides }: SceneInputs): readonly unknown[] =>
  [document.cavities, document.cavityText, document.frames?.cavityTrack, document.frames?.count, document.lattice, overrides, cavityPaint(document, settings).key, readBy(settings)];
