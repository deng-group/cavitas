import type { CavityDocument, CavityTrackDocument, SceneDocument, TrackedCavityDocument, Vec3 } from "../types";
import { robustSmooth, SPHERE_SMOOTHING } from "../viewer/cavity-smooth";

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
  radius: number;
}

const smoothings = new WeakMap<CavityTrackDocument, Map<string, SmoothedStand>[]>();

/**
 * Every tracked cavity's path through the frames, smoothed once per track (`viewer/cavity-smooth.ts`): each name's
 * unbroken run of frames, its centres unwrapped across the cell's faces, fitted in fractional coordinates so a run
 * whose cell changes is smoothed as one whose cell stands still.
 *
 * It belongs to the track rather than to any one drawing of it. It was the fixed-cell card's own step
 * (`cavity-band.ts`), so a run whose cell changes, drawn as a scene a frame (`dressedFrame`), put each sphere at its
 * frame's raw search answer and the spheres jumped with every frame's thermal noise (user, 2026-11-07: "the cavity
 * sphere now also jumps"; "this should be a sysmtatic fix ... avoid any future occurance"). Every reader of a frame's
 * cavities goes through `cavitiesOnFrame`, so every one now reads the same smoothed path.
 */
export function smoothedTrack(track: CavityTrackDocument): Map<string, SmoothedStand>[] {
  const known = smoothings.get(track);
  if (known) return known;
  const stands = track.frames.map(() => new Map<string, SmoothedStand>());
  const runs = new Map<string, { frames: number[]; at: Vec3[]; radii: number[] }[]>();
  track.frames.forEach((cavities, frame) => {
    for (const cavity of cavities ?? []) {
      const own = runs.get(cavity.label) ?? [];
      runs.set(cavity.label, own);
      const run = own[own.length - 1];
      if (run && run.frames[run.frames.length - 1] === frame - 1) {
        const last = run.at[run.at.length - 1];
        run.frames.push(frame);
        run.at.push(cavity.fractional.map((value, axis) => value - Math.round(value - last[axis])) as Vec3);
        run.radii.push(cavity.radius);
      } else {
        own.push({ frames: [frame], at: [[...cavity.fractional] as Vec3], radii: [cavity.radius] });
      }
    }
  });
  for (const [label, own] of runs) {
    for (const run of own) {
      const axes = [0, 1, 2].map((axis) => robustSmooth(run.at.map((point) => point[axis]), SPHERE_SMOOTHING));
      const radii = robustSmooth(run.radii, SPHERE_SMOOTHING);
      run.frames.forEach((frame, at) => {
        // Only the fit's own correction: the whole cells the unwrap added stay out, so the sphere keeps its image. A
        // correction within rounding is none, so a path the fit keeps (a steady drift) is drawn exactly as searched.
        const shift = [0, 1, 2].map((axis) => axes[axis][at] - run.at[at][axis]) as Vec3;
        const radius = Math.max(0, radii[at]);
        const raw = run.radii[at];
        stands[frame].set(label, {
          shift: shift.map((value) => (Math.abs(value) < 1e-9 ? 0 : value)) as Vec3,
          radius: Math.abs(radius - raw) < 1e-9 ? raw : radius,
        });
      });
    }
  }
  smoothings.set(track, stands);
  return stands;
}

/** The cavities to draw on one frame: the tracked ones, each on its smoothed path (`smoothedTrack`), or the scene's own. */
export function cavitiesOnFrame(document: SceneDocument, frame: number): CavityDocument[] {
  const track = cavityTrack(document);
  const searched = searchedFrame(document, frame);
  const own = track?.frames[searched];
  if (pendingTrack(document) && !own) return [];
  if (!track || !own) return document.cavities;
  const stands = smoothedTrack(track)[searched];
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
      {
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
      },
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
  followed?: { reference: SceneDocument; track: CavityTrackDocument | null }): SceneDocument {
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
  // spline (`rust/cavitas-desktop/src/smooth_frames.rs`); the image the search gave it is kept.
  const { matrix, inverse } = own.lattice;
  const inCell = (cavity: CavityDocument): Vec3 => {
    const image = [0, 1, 2].map((axis) => Math.round(
      cavity.cartesian[0] * inverse[0][axis] + cavity.cartesian[1] * inverse[1][axis] + cavity.cartesian[2] * inverse[2][axis]
      - cavity.fractional[axis]));
    const at = [0, 1, 2].map((axis) => cavity.fractional[axis] + image[axis]);
    return [0, 1, 2].map((axis) => at[0] * matrix[0][axis] + at[1] * matrix[1][axis] + at[2] * matrix[2][axis]) as Vec3;
  };
  const cavities = cavitiesOnFrame(scene, index).map((cavity) => ({
    ...cavity,
    cartesian: inCell(cavity),
    index: place.get(cavity.label) ?? track.labels.length,
    source: sources.get(cavity.label) ?? [],
    segments: undefined,
    segmentAreas: undefined,
  })).sort((first, second) => first.index - second.index || first.label.localeCompare(second.label));
  const regions = track.regions?.[index];
  const colorOf = new Map(cavities.map((cavity) => [cavity.label, cavity.color]));
  const cavityRegions = regions
    ? { grid: regions.grid, reason: null, regions: regions.labels.map((label) => ({
        label: label ?? "", members: label ? [label] : [], color: (label && colorOf.get(label)) || "", volume: 0 })) }
    : undefined;
  return { ...own, ...fields, cavities, ...(cavityRegions ? { cavityRegions } : {}) };
}
