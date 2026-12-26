/** What the cavities draw: one layer worked out from the scene, its marks and its regions the same objects for as long as what they are drawn from is. */
import type { Describe, Marks, Regions, SceneInputs } from "../../feature/public";
import { cavityLegend, type CavityLegendEntry } from "./legend";
import { cavityMarks, marksReadFrom, type CavityMark } from "./marks";
import { cavityRegions, regionsReadFrom } from "./regions";

/** How many answers are kept: a scene on screen, the same placed in its window, and a step's two ends. */
const KEPT = 4;

/** `work`, done again only when one of the parts it reads is another. */
function remembered<T>(reads: (inputs: SceneInputs) => readonly unknown[], work: (inputs: SceneInputs) => T): (inputs: SceneInputs) => T {
  let held: { parts: readonly unknown[]; answer: T }[] = [];
  return (inputs) => {
    const parts = reads(inputs);
    const known = held.find((each) => each.parts.every((part, at) => part === parts[at]));
    if (known) return known.answer;
    const answer = work(inputs);
    held = [{ parts, answer }, ...held].slice(0, KEPT);
    return answer;
  };
}

/** The layer of one viewer; `searching` says whether a search this scene is waiting for has yet to answer. */
export function cavityLayer(searching: (inputs: SceneInputs) => boolean = () => false): Describe {
  const marks = remembered<Marks<CavityMark>>(marksReadFrom, cavityMarks);
  const regions = remembered<Regions | null>(regionsReadFrom, cavityRegions);
  return (inputs) => ({
    marks: marks(inputs),
    regions: regions(inputs),
    waiting: searching(inputs),
    legend: { cavities: (entry, pen) => cavityLegend(entry as CavityLegendEntry & { layout: string }, inputs, pen) },
  });
}
