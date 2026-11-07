import type { Cell, CavityOverride, SceneDocument, Settings, Vec3 } from "../types";
import type { ArrowMark, Ball, Lens } from "./arrows";
import { meetsMarks, type LabelRun, type LabelSpec } from "./labels";
import { linesOf } from "./label-paint";
import { borderOf, fittedSize, INK, type Bordered } from "./atom-text";
import { admitted, markersFor } from "./shapes";
import { cavitiesOnFrame } from "../state/cavity-track";

/**
 * Text on cavity markers -- a cavity's own label, or words, a number or math
 * a caller gave it -- and where each stands, how large, in what ink.
 *
 * Text stands at the centre of its marker's circle. Down an axis cavities
 * line up one behind another and share a centre; there the nearer cavity's
 * text keeps it, and each one behind is left out, naming the one in front --
 * or, with `leader`, moved out by the `text=` planner (`labels.ts`), clear of
 * every text, label and motion mark, on a line to its own circle. A centre a
 * motion mark's painted shape covers is held as well: the mark stays where it
 * was planned and the text moves, always -- to the nearest place inside its
 * own circle clear of every mark and text, or when the circle has none, out
 * on a leader as above.
 *
 * It has the look of text on atoms (`atom-text.ts`): near-black inside a
 * white border, at weight 600, the texts of one spec at one size, the largest
 * that fits every chosen marker within 7 and 12 px unless the spec gives one.
 * It goes on the marker drawn for the cavity in the central cell, and with
 * `periodic` on every other copy of it drawn too.
 */

/** One `cavity_text=` entry as Python resolved it: a cavity's label and what is printed on it, pairwise. */
export interface CavityTextSpec {
  labels: string[];
  texts: string[];
  runs: LabelRun[][];
  /** Type size in CSS pixels, or null to fit the markers. */
  size: number | null;
  /** CSS colour of the ink, or null for near-black. */
  color: string | null;
  /** Whether the copies drawn across faces and in the surrounding cells carry it too. */
  periodic: boolean;
  /** Whether a text whose centre a nearer cavity's text holds is moved out on a leader rather than left out. */
  leader: boolean;
  /** The border's colour: absent for white, null for none. */
  halo?: string | null;
  /** How far the border reaches beyond the glyphs, CSS pixels; absent or null for 0.16 em. */
  haloWidth?: number | null;
}

/** One marker drawn for a cavity, where it stands in the camera's frame and how large it is. */
export interface CavitySpot {
  label: string;
  at: Vec3;
  radius: number;
  /** Whether it is the cavity's own marker, in the central cell, rather than a copy of it. */
  own: boolean;
}

export interface CavityTextMark extends Bordered {
  label: string;
  text: string;
  runs: LabelRun[];
  /** The text's centre on screen, CSS pixels. */
  at: [number, number];
  size: number;
  color: string;
  /** Whether it stands on a copy of the marker rather than on the cavity's own. */
  copy: boolean;
  /** Whether a motion mark over its centre moved it within its marker. */
  nudged?: boolean;
}

/** Text moved off a marker whose centre a nearer cavity's text holds: the label spec the label planner places, and the marker as its group. */
export interface CavityLabel {
  spec: LabelSpec;
  marker: Ball;
}

export interface UnprintedCavity {
  label: string;
  reason: string;
}

/**
 * Every marker the scene draws for the cavities of frame `index`, in the
 * scene's own frame, each moved by as far as the cavity layer has it stand
 * from its place (`CavityLayer.shifts`).
 */
export function cavitySpots(
  document: SceneDocument,
  settings: Settings,
  overrides: Record<string, CavityOverride>,
  cells: readonly Cell[],
  index: number,
  shifts: Record<string, Vec3>,
): { label: string; center: Vec3; radius: number; own: boolean }[] {
  if (!settings.showCavities) return [];
  const shown = { ...document, cavities: cavitiesOnFrame(document, index) };
  return admitted(shown.cavities, settings).flatMap((cavity) => {
    const shift = shifts[cavity.label] ?? [0, 0, 0];
    return markersFor(cavity, shown, settings, overrides[cavity.label], cells as Cell[]).map((marker, order) => ({
      label: cavity.label,
      center: [marker.center[0] + shift[0], marker.center[1] + shift[1], marker.center[2] + shift[2]] as Vec3,
      radius: cavity.radius,
      own: order === 0,
    }));
  });
}

export function planCavityText(input: {
  specs: readonly CavityTextSpec[];
  spots: readonly CavitySpot[];
  lens: Lens;
  /** Width of runs at 1 px type, CSS pixels. */
  widthOf(runs: readonly LabelRun[]): number;
  /** The motion marks the picture paints. */
  marks?: readonly ArrowMark[];
}): { texts: CavityTextMark[]; beside: CavityLabel[]; omitted: UnprintedCavity[] } {
  const placed: (CavityTextMark & { depth: number; radius: number; spot: CavitySpot; leader: boolean; given: Pick<LabelSpec, "halo" | "haloWidth"> })[] = [];
  const beside: CavityLabel[] = [];
  const omitted: UnprintedCavity[] = [];
  for (const spec of input.specs) {
    const shown: { label: string; text: string; runs: LabelRun[]; at: [number, number]; radius: number; copy: boolean; depth: number; spot: CavitySpot }[] = [];
    spec.labels.forEach((label, index) => {
      const spots = input.spots.filter((spot) => spot.label === label && (spot.own || spec.periodic));
      if (!spots.some((spot) => spot.own)) {
        omitted.push({ label, reason: "its marker is not drawn in the central cell in front of the camera" });
      }
      for (const spot of spots) {
        shown.push({
          label,
          text: spec.texts[index],
          runs: spec.runs[index],
          at: input.lens.screen(spot.at),
          radius: spot.radius / input.lens.perPixel(spot.at),
          copy: !spot.own,
          depth: spot.at[2],
          spot,
        });
      }
    });
    const size = spec.size ?? fittedSize(shown, input.widthOf);
    const color = spec.color ?? INK;
    const border = borderOf(spec, size);
    const given = { ...(spec.halo !== undefined ? { halo: spec.halo } : {}), ...(spec.haloWidth ? { haloWidth: spec.haloWidth } : {}) };
    for (const one of shown) placed.push({ ...one, size, color, leader: spec.leader, ...border, given });
  }
  const texts: CavityTextMark[] = [];
  // A text moved off an arrow still holds its centre for the copies behind it.
  const holding: CavityTextMark[] = [];
  const box = (mark: CavityTextMark) => ({ half: (input.widthOf(mark.runs) * mark.size) / 2, tall: (linesOf(mark.runs).length * mark.size) / 2 });
  const held = (mark: CavityTextMark, at: readonly number[], among: readonly CavityTextMark[]) => among.find((other) => {
    const own = box(mark), theirs = box(other);
    return Math.abs(other.at[0] - at[0]) < own.half + theirs.half && Math.abs(other.at[1] - at[1]) < own.tall + theirs.tall;
  });
  for (const { depth: _depth, radius, spot, leader, given, ...mark } of placed.sort((near, far) => far.depth - near.depth)) {
    const own = box(mark);
    const front = held(mark, mark.at, [...texts, ...holding]);
    const border = mark.size * mark.haloEm;
    const covered = (at: readonly number[]) => meetsMarks({ left: at[0] - own.half - border, right: at[0] + own.half + border,
      top: at[1] - own.tall - border, bottom: at[1] + own.tall + border }, input.marks ?? []);
    const marked = !front && covered(mark.at);
    if (marked) holding.push(mark);
    const inside = marked ? nudge(mark.at, own.half + border, own.tall + border, radius, (at) => !covered(at) && !held(mark, at, texts)) : null;
    if (!front && !marked) texts.push(mark);
    else if (inside) texts.push({ ...mark, at: inside, nudged: true });
    else if (front && !leader) omitted.push({ label: mark.label, reason: `its centre is held by ${front.label}'s text, whose cavity is nearer the camera; give leader=True or turn the camera` });
    else beside.push({
      spec: { text: mark.text, sites: [], runs: mark.runs, color: mark.color, size: mark.size, margin: 4, leader: true, at: null, cavity: { label: mark.label, copy: mark.copy }, ...given },
      marker: { site: -1, at: spot.at, radius: spot.radius },
    });
  }
  return { texts, beside, omitted };
}

/** Headings a text is nudged along inside its marker, straight before slanted. */
const HEADINGS: readonly [number, number][] = [[0, -1], [0, 1], [-1, 0], [1, 0], ...[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(
  ([x, y]) => [x * Math.SQRT1_2, y * Math.SQRT1_2] as [number, number])];

/**
 * The nearest centre, a pixel at a time, where a box `half` by `tall` either side stays inside the circle of
 * `radius` round `at` and `clear` holds, or null when the circle has no such place.
 */
function nudge(at: readonly [number, number], half: number, tall: number, radius: number,
  clear: (centre: [number, number]) => boolean): [number, number] | null {
  for (let step = 1; step <= radius; step += 1) {
    for (const [x, y] of HEADINGS) {
      if (Math.hypot(Math.abs(x * step) + half, Math.abs(y * step) + tall) > radius) continue;
      const centre: [number, number] = [at[0] + x * step, at[1] + y * step];
      if (clear(centre)) return centre;
    }
  }
  return null;
}
