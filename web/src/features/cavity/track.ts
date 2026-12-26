import { smoothMarkerSeries } from "../../feature/public";
import type { CavityDocument, CavityTrackDocument, SceneDocument, TrackedCavityDocument, Vec3 } from "./document";
import { smoothCavity } from "./smooth";

/** The damping a viewer opens with, in frames. */
const DAMPING = 10;

/**
 * A sequence's cavities on one frame, when somebody has asked for them followed.
 *
 * A scene opens with one frame's cavities and draws them over every frame.
 * Once the session has searched every frame and linked them (see
 * `cavitas/studio/cavity_track.py`), the frame on screen has cavities of its
 * own: the same voids moved and resized, a void that split into two named
 * `A1a` and `A1b`, one that closed simply absent, one that opened named `N1`.
 * Each is drawn as the reference cavity it descends from is drawn — its colour,
 * its family — so a marker keeps its look while the framework moves it.
 */

export function cavityTrack(document: SceneDocument): CavityTrackDocument | null {
  return document.frames?.cavityTrack ?? null;
}

/** A badge's own place, carried by a frame that was dressed, apart from its marker's centre. */
type AnchoredCavity = CavityDocument & { labelAnchor?: Vec3 };
export const labelAnchorOf = (cavity: CavityDocument): Vec3 => (cavity as AnchoredCavity).labelAnchor ?? cavity.cartesian;
const anchored = (cavity: CavityDocument, labelAnchor: Vec3): CavityDocument => ({ ...cavity, labelAnchor }) as AnchoredCavity;

/** Interim geometry has no permanent names until future frames settle events. */
export function pendingTrack(document: SceneDocument): boolean {
  return Boolean((cavityTrack(document) as (CavityTrackDocument & { pending?: boolean }) | null)?.pending);
}

/**
 * The reference cavity a tracked one descends from, for how it is drawn: its
 * own label, the label a split child was cut from (`A1a` from `A1`), or the
 * first of the cavities it came from.
 */
function ancestor(document: SceneDocument, tracked: TrackedCavityDocument): CavityDocument | undefined {
  const named = (label: string) =>
    document.cavities.find((cavity) => cavity.label === label) ??
    document.cavities.find((cavity) => cavity.label === label.replace(/[a-z]+$/, ""));
  return named(tracked.label) ?? tracked.source.map(named).find(Boolean);
}

/**
 * The frame whose own cavities stand for `frame`: itself, or, while the frames are still being searched, the last
 * searched one, so a frame not searched yet holds the cavities still rather than showing none (user, 2026-11-06:
 * "rather, I demand smooth").
 */
export function searchedFrame(document: SceneDocument, frame: number): number {
  const track = cavityTrack(document);
  if (!track || track.frames[frame] || !pendingTrack(document)) return frame;
  let last = Math.min(frame, track.frames.length - 1);
  while (last > 0 && !track.frames[last]) last -= 1;
  return last;
}

/** Where a tracked cavity stands on one frame once its path is smoothed: the move from its own search, fractional. */
interface SmoothedStand {
  shift: Vec3;
  labelShift: Vec3;
  radius: number;
}

const smoothings = new WeakMap<CavityTrackDocument, Map<number, Map<string, SmoothedStand>[]>>();

/**
 * Every tracked cavity's path through the frames, smoothed once per track and damping (`engine/smoother.ts`): each name's
 * unbroken run of frames, its centres unwrapped across the cell's faces, fitted in fractional coordinates so a run
 * whose cell changes is smoothed as one whose cell stands still.
 *
 * It belongs to the track rather than to any one drawing of it. It was the fixed-cell card's own step
 * (`cavity-band.ts`), so a run whose cell changes, drawn as a scene a frame (`dressedFrame`), put each sphere at its
 * frame's raw search answer and the spheres jumped with every frame's thermal noise (user, 2026-11-07: "the cavity
 * sphere now also jumps"; "this should be a sysmtatic fix ... avoid any future occurance"). Every reader of a frame's
 * cavities goes through `cavitiesOnFrame`, so every one now reads the same smoothed path.
 */
export function smoothedTrack(track: CavityTrackDocument, damping = DAMPING): Map<string, SmoothedStand>[] {
  let byDamping = smoothings.get(track);
  const known = byDamping?.get(damping);
  if (known) return known;
  if (!byDamping) smoothings.set(track, (byDamping = new Map()));
  const stands = smoothMarkerSeries(track.frames.map(frame => frame?.map(item => ({
    id: item.label, fractional: item.fractional, radius: item.radius,
  }))), (values, factor = 1) => smoothCavity(values, damping, factor));
  byDamping.set(damping, stands);
  return stands;
}

/** The cavities to draw on one frame: the tracked ones, each on its smoothed path (`smoothedTrack`), or the scene's own. */
export function cavitiesOnFrame(document: SceneDocument, frame: number, damping = DAMPING): CavityDocument[] {
  const track = cavityTrack(document);
  const searched = searchedFrame(document, frame);
  const own = track?.frames[searched];
  if (pendingTrack(document) && !own) return [];
  if (!track || !own) return document.cavities;
  const stands = smoothedTrack(track, damping)[searched];
  const matrix = document.lattice.matrix;
  const fallback = document.cavities[0];
  return own.flatMap((tracked, index) => {
    const template = ancestor(document, tracked) ?? fallback;
    if (!template) return [];
    const stand = stands?.get(tracked.label);
    const shift = stand?.shift ?? [0, 0, 0];
    const moved = shift.some((value) => value !== 0);
    const radius = stand?.radius ?? tracked.radius;
    return [
      anchored({
        ...template,
        index: document.cavities.length + index,
        label: tracked.label,
        ...(tracked.color ? { color: tracked.color, group: tracked.label.replace(/\d+$/, "") } : {}),
        radius,
        diameter: 2 * radius,
        cartesian: moved ? [0, 1, 2].map((axis) => tracked.cartesian[axis] +
          shift[0] * matrix[0][axis] + shift[1] * matrix[1][axis] + shift[2] * matrix[2][axis]) as Vec3 : tracked.cartesian,
        fractional: moved ? [0, 1, 2].map((axis) => tracked.fractional[axis] + shift[axis]) as Vec3 : tracked.fractional,
        boundaryImages: tracked.boundaryImages,
      }, [0, 1, 2].map((axis) => tracked.cartesian[axis] +
        (stand?.labelShift[0] ?? 0) * matrix[0][axis] + (stand?.labelShift[1] ?? 0) * matrix[1][axis] +
        (stand?.labelShift[2] ?? 0) * matrix[2][axis]) as Vec3),
    ];
  });
}

/** The tracked cavity a guest's centre is in on one frame, or null. */
export function homeOnFrame(document: SceneDocument, guest: string, frame: number): string | null {
  if (pendingTrack(document)) return null;
  return cavityTrack(document)?.homes[guest]?.[frame] ?? null;
}

/** How a tracked cavity came to be what it is on this frame, in a few words. */
export function eventOnFrame(document: SceneDocument, label: string, frame: number): string | null {
  if (pendingTrack(document)) return null;
  const tracked = cavityTrack(document)?.frames[frame]?.find((cavity) => cavity.label === label);
  if (!tracked) return null;
  if (tracked.event === "split") return `split from ${tracked.source[0]}`;
  if (tracked.event === "merged") return `merged from ${tracked.source.join(" and ")}`;
  if (tracked.event === "born") return "opened here";
  return null;
}

/**
 * One frame of a run whose cell changes, as its own scene, dressed with the cavities followed through the run.
 *
 * Each frame of such a run is a scene of its own (`spec/desktop/app.md`). Its cavities are the track's for that frame,
 * drawn as the reference search draws them, each with the cavities it came from, and its regions the frame's own; until
 * the track arrives, the reference search's cavities and regions stand on every frame where they stood in its cell, so
 * no frame is searched on its own and nothing comes and goes as the run plays (user, 2026-11-06: "in between md
 * playing frames, it uses spline to smoothly go through frames, with smart connection of different frame cavities").
 */
export function dressedFrame(frame: SceneDocument, index: number, run: string,
  followed?: { reference: SceneDocument; track: CavityTrackDocument | null },
  damping = DAMPING): SceneDocument {
  const own = { ...frame, selectionIndex: index, selectionRun: run };
  if (!followed) return own;
  const { reference, track } = followed;
  const fields = {
    ...(reference.search ? { search: reference.search } : {}),
    ...(reference.grouping !== undefined ? { grouping: reference.grouping } : {}),
  };
  if (!track) {
    const matrix = own.lattice.matrix;
    const cavities = reference.cavities.map((cavity) => ({
      ...cavity,
      cartesian: [0, 1, 2].map((axis) =>
        cavity.fractional[0] * matrix[0][axis] + cavity.fractional[1] * matrix[1][axis] + cavity.fractional[2] * matrix[2][axis]) as Vec3,
      segments: undefined,
      segmentAreas: undefined,
    }));
    return { ...own, ...fields, cavities, ...(reference.cavityRegions ? { cavityRegions: reference.cavityRegions } : {}) };
  }
  // The frame's own cell, so a smoothed cavity's move from its search is carried into this frame's coordinates.
  const scene = { ...reference, lattice: own.lattice,
    frames: { ...(reference.frames ?? {}), count: track.frames.length, cavityTrack: track } } as SceneDocument;
  const sources = new Map((track.frames[index] ?? []).map((cavity) => [cavity.label, cavity.source]));
  // A cavity is the same marker on every frame: its index is its name's place in the track, and the frames list them
  // in that order.
  const place = new Map(track.labels.map((label, at) => [label, at]));
  // Each sphere at its fractional place in the cell the frame is drawn in, which smooth motion fits with a damped
  // spline (`rust/cavitas-scene/src/smooth_frames.rs`); the image the search gave it is kept.
  const { matrix, inverse } = own.lattice;
  const inCell = (cavity: CavityDocument): Vec3 => {
    const image = [0, 1, 2].map((axis) => Math.round(
      cavity.cartesian[0] * inverse[0][axis] + cavity.cartesian[1] * inverse[1][axis] + cavity.cartesian[2] * inverse[2][axis]
      - cavity.fractional[axis]));
    const at = [0, 1, 2].map((axis) => cavity.fractional[axis] + image[axis]);
    return [0, 1, 2].map((axis) => at[0] * matrix[0][axis] + at[1] * matrix[1][axis] + at[2] * matrix[2][axis]) as Vec3;
  };
  const cavities = cavitiesOnFrame(scene, index, damping).map((cavity) => {
    const cartesian = inCell(cavity);
    const labelAnchor = labelAnchorOf(cavity).map((value, axis) => value - cavity.cartesian[axis] + cartesian[axis]) as Vec3;
    return anchored({
      ...cavity,
      cartesian,
      index: place.get(cavity.label) ?? track.labels.length,
      source: sources.get(cavity.label) ?? [],
      segments: undefined,
      segmentAreas: undefined,
    }, labelAnchor);
  }).sort((first, second) => first.index - second.index || first.label.localeCompare(second.label));
  const regions = track.regions?.[index];
  const colorOf = new Map(cavities.map((cavity) => [cavity.label, cavity.color]));
  const cavityRegions = regions
    ? { grid: regions.grid, reason: null, regions: regions.labels.map((label) => ({
        label: label ?? "", members: label ? [label] : [], color: (label && colorOf.get(label)) || "", volume: 0 })) }
    : undefined;
  return { ...own, ...fields, cavities, ...(cavityRegions ? { cavityRegions } : {}) };
}

/** Which cavity of frame `first` is which of the next: the search's own overlap answer, turned from away-from-the-reference to forward in time. */
export function linksBetween(document: SceneDocument, first: number, before: readonly string[], after: readonly string[]): [string | null, string | null][] {
  const track = cavityTrack(document), pairs: [string | null, string | null][] = [];
  if (track && track.frames[first] && track.frames[first + 1]) {
    const later = first >= track.reference;
    const children = later ? track.frames[first + 1] : track.frames[first];
    const parents = new Set(later ? before : after);
    const own = new Set(later ? after : before);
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
    const old = new Set(before), next = new Set(after);
    for (const label of before) pairs.push([label, next.has(label) ? label : null]);
    for (const label of after) if (!old.has(label)) pairs.push([null, label]);
  }
  return pairs;
}

const stillAt = new Map<number, (frame: number) => number>(), searchedOf = new WeakMap<CavityTrackDocument, (frame: number) => number>();
// Each is made in a function of its own: one that is kept for good must not hold a scene it stood beside.
const alwaysAt = (reference: number) => () => reference;
const lastSearched = (document: SceneDocument) => (frame: number) => searchedFrame(document, frame);
/** The searched frame whose cavities stand for each frame, which the framework then carries; null when every frame has its own. The same function for as long as the answer is. */
export function standsFor(document: SceneDocument, followed: boolean): ((frame: number) => number) | null {
  const track = cavityTrack(document);
  if (track && followed) {
    if (!pendingTrack(document)) return null;
    let searched = searchedOf.get(track);
    if (!searched) searchedOf.set(track, (searched = lastSearched(document)));
    return searched;
  }
  const reference = document.frames?.reference ?? 0;
  let still = stillAt.get(reference);
  if (!still) stillAt.set(reference, (still = alwaysAt(reference)));
  return still;
}
