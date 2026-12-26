/**
 * Words printed on a scene layer's marks -- a mark's own name, or words, a number or math a caller gave it -- and where
 * each stands, how large, in what ink (`spec/figure/cavity-text.md`).
 *
 * Text stands at the centre of its mark's circle. Down an axis marks line up one behind another and share a centre; there
 * the nearer one's text keeps it, and each one behind is left out, naming the one in front -- or, with `leader`, moved out
 * by the `text=` planner (`labels.ts`), clear of every text, label and motion arrow, on a line to its own circle. A centre
 * a motion arrow's painted shape covers is held as well: the arrow stays where it was planned and the text moves -- to the
 * nearest place inside its own circle clear of everything, or when the circle has none, out on a leader.
 */
import { planElementText, type ElementTextMark, type ElementTextSpec } from "../engine/labels";
import type { SceneLayer } from "../engine/scene-layers";
import type { SceneDocument, Vec3 } from "../types";
import type { ArrowMark, Ball, Lens } from "./arrows";
import type { LabelRun, LabelSpec } from "./labels";
import { markSpots, type MarkGround, type MarkSpot } from "./marks";

/** What one layer prints on its marks, and what it calls them. */
export interface MarkWords { kind: string; specs: readonly ElementTextSpec[]; spots: readonly MarkSpot[] }

export type MarkTextMark = Omit<ElementTextMark, "id"> & { label: string };
/** Text moved off a mark: the label the label planner places, and the mark as its group. */
export interface MarkLabel { spec: LabelSpec; marker: Ball }
export interface UnprintedMark { label: string; reason: string }

/** The words of every layer, with the places its marks are drawn at; nothing is worked out for a scene with no text on them. */
export function markText(document: SceneDocument, layers: readonly SceneLayer[], ground: MarkGround, index: number, shifts: () => Record<string, Vec3>): MarkWords[] {
  const named = document.text?.some((spec) => spec.target && "cavity" in spec.target);
  return layers.flatMap((layer) => {
    const { marks } = layer;
    if (!marks || !(named || marks.text?.length)) return [];
    return [{ kind: marks.kind, specs: marks.text ?? [], spots: markSpots([layer], ground, index, shifts()) }];
  });
}

/** Every mark's words placed for the camera; `beside` are the ones that go out on a leader. */
export function planMarkText({ words, lens, widthOf, marks, inCamera, behind }: {
  words: readonly MarkWords[]; lens: Lens;
  widthOf(runs: readonly LabelRun[]): number; marks?: readonly ArrowMark[];
  inCamera(point: Vec3): Vec3; behind(point: Vec3): boolean;
}): { texts: (MarkTextMark & { kind: string })[]; beside: MarkLabel[]; omitted: UnprintedMark[] } {
  const texts: (MarkTextMark & { kind: string })[] = [], beside: MarkLabel[] = [], omitted: UnprintedMark[] = [];
  for (const { kind, specs, spots } of words) {
    if (!specs.length) continue;
    const plan = planElementText({ specs, lens, widthOf, marks, spots: spots.flatMap(({ center, label, ...spot }) => {
      const at = inCamera(center);
      return behind(at) ? [] : [{ ...spot, id: label, at }];
    }) });
    texts.push(...plan.texts.map(({ id, ...mark }) => ({ ...mark, label: id, kind })));
    beside.push(...plan.beside.map(({ spec: { element, ...spec }, marker }) => ({ marker, spec: { ...spec, sites: [], mark: { label: element.id, copy: element.copy } } })));
    omitted.push(...plan.omitted.map(({ id, reason }) => ({ label: id, reason: reason.replace("whose element is nearer", `whose ${kind} is nearer`) })));
  }
  return { texts, beside, omitted };
}
