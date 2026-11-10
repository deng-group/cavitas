import { planElementText } from "../engine/labels";
import type { Bordered } from "./atom-text";
import { cavityLabelAnchor } from "../state/cavity-label-anchor";
import { motionDamping } from "../lib/cell-damping";
import type { Cell, CavityOverride, SceneDocument, Settings, Vec3 } from "../types";
import type { ArrowMark, Ball, Lens } from "./arrows";
import { type LabelRun, type LabelSpec } from "./labels";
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
  const shown = { ...document, cavities: cavitiesOnFrame(document, index, motionDamping(settings)) };
  return admitted(shown.cavities, settings).flatMap((cavity) => {
    const shift = shifts[cavity.label] ?? [0, 0, 0];
    const anchor = cavityLabelAnchor(cavity);
    return markersFor(cavity, shown, settings, overrides[cavity.label], cells as Cell[]).map((marker, order) => ({
      label: cavity.label,
      center: marker.center.map((value, axis) => value + shift[axis] + anchor[axis] - cavity.cartesian[axis]) as Vec3,
      radius: cavity.radius,
      own: order === 0,
    }));
  });
}

export function planCavityText(input: {
  specs: readonly CavityTextSpec[]; spots: readonly CavitySpot[]; lens: Lens;
  widthOf(runs: readonly LabelRun[]): number; marks?: readonly ArrowMark[];
}): { texts: CavityTextMark[]; beside: CavityLabel[]; omitted: UnprintedCavity[] } {
  const result = planElementText({ ...input,
    specs: input.specs.map(({ labels, ...spec }) => ({ ...spec, ids: labels })),
    spots: input.spots.map(({ label, ...spot }) => ({ ...spot, id: label })),
  });
  return {
    texts: result.texts.map(({ id, ...mark }) => ({ ...mark, label: id })),
    beside: result.beside.map(({ spec: { element, ...spec }, marker }) => ({
      marker, spec: { ...spec, sites: [], cavity: { label: element.id, copy: element.copy } },
    })),
    omitted: result.omitted.map(({ id, reason }) => ({ label: id,
      reason: reason.replace("whose element is nearer", "whose cavity is nearer") })),
  };
}
