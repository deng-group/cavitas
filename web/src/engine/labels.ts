import type { Vec3 } from "../types";
import type { ArrowMark, Ball, Lens } from "../viewer/arrows";
import { meetsMarks, type LabelRun, type LabelSpec } from "../viewer/labels";
import { linesOf } from "../viewer/label-paint";
import { borderOf, fittedSize, INK, type Bordered } from "../viewer/atom-text";

/** One `element text` entry as Python resolved it: an element's label and what is printed on it, pairwise. */
export interface ElementTextSpec {
  ids: string[];
  texts: string[];
  runs: LabelRun[][];
  /** Type size in CSS pixels, or null to fit the markers. */
  size: number | null;
  /** CSS colour of the ink, or null for near-black. */
  color: string | null;
  /** Whether the copies drawn across faces and in the surrounding cells carry it too. */
  periodic: boolean;
  /** Whether a text whose centre a nearer element's text holds is moved out on a leader rather than left out. */
  leader: boolean;
  /** The border's colour: absent for white, null for none. */
  halo?: string | null;
  /** How far the border reaches beyond the glyphs, CSS pixels; absent or null for 0.16 em. */
  haloWidth?: number | null;
}

/** One marker drawn for a element, where it stands in the camera's frame and how large it is. */
export interface ElementSpot {
  id: string;
  at: Vec3;
  radius: number;
  /** Whether it is the element's own marker, in the central cell, rather than a copy of it. */
  own: boolean;
}

export interface ElementTextMark extends Bordered {
  id: string;
  text: string;
  runs: LabelRun[];
  /** The text's centre on screen, CSS pixels. */
  at: [number, number];
  size: number;
  color: string;
  /** Whether it stands on a copy of the marker rather than on the element's own. */
  copy: boolean;
  /** Whether a motion mark over its centre moved it within its marker. */
  nudged?: boolean;
}

/** Text moved off a marker whose centre a nearer element's text holds: the label spec the label planner places, and the marker as its group. */
export interface ElementLabel {
  spec: Pick<LabelSpec, "text" | "runs" | "color" | "size" | "margin" | "leader" | "at" | "halo" | "haloWidth"> & {
    element: { id: string; copy: boolean };
  };
  marker: Ball;
}

export interface UnprintedElement {
  id: string;
  reason: string;
}

export function planElementText(input: {
  specs: readonly ElementTextSpec[];
  spots: readonly ElementSpot[];
  lens: Lens;
  /** Width of runs at 1 px type, CSS pixels. */
  widthOf(runs: readonly LabelRun[]): number;
  /** The motion marks the picture paints. */
  marks?: readonly ArrowMark[];
}): { texts: ElementTextMark[]; beside: ElementLabel[]; omitted: UnprintedElement[] } {
  const placed: (ElementTextMark & { depth: number; radius: number; spot: ElementSpot; leader: boolean; given: Pick<LabelSpec, "halo" | "haloWidth"> })[] = [];
  const beside: ElementLabel[] = [];
  const omitted: UnprintedElement[] = [];
  for (const spec of input.specs) {
    const shown: { id: string; text: string; runs: LabelRun[]; at: [number, number]; radius: number; copy: boolean; depth: number; spot: ElementSpot }[] = [];
    spec.ids.forEach((label, index) => {
      const spots = input.spots.filter((spot) => spot.id === label && (spot.own || spec.periodic));
      if (!spots.some((spot) => spot.own)) {
        omitted.push({ id: label, reason: "its marker is not drawn in the central cell in front of the camera" });
      }
      for (const spot of spots) {
        shown.push({
          id: label,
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
  const texts: ElementTextMark[] = [];
  // A text moved off an arrow still holds its centre for the copies behind it.
  const holding: ElementTextMark[] = [];
  const box = (mark: ElementTextMark) => ({ half: (input.widthOf(mark.runs) * mark.size) / 2, tall: (linesOf(mark.runs).length * mark.size) / 2 });
  const held = (mark: ElementTextMark, at: readonly number[], among: readonly ElementTextMark[]) => among.find((other) => {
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
    else if (front && !leader) omitted.push({ id: mark.id, reason: `its centre is held by ${front.id}'s text, whose element is nearer the camera; give leader=True or turn the camera` });
    else beside.push({
      spec: { text: mark.text, runs: mark.runs, color: mark.color, size: mark.size, margin: 4, leader: true, at: null, element: { id: mark.id, copy: mark.copy }, ...given },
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
