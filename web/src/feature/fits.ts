/** Features that say which structures they are for (`Feature.fits`): each runs while one of them is on screen, and starts anew with the next. */
import { sitesOf } from "../document/sites";
import { onDispose, paneSlot, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import type { SceneDocument } from "../types";
import { runOf } from "./run";
import type { Feature } from "./types";

const watching = paneSlot((_runtime: Runtime) => new Map<string, () => void>());

export const isFitting = (runtime: Runtime, id: string): boolean => watching(runtime).has(id);

export function stopFitting(runtime: Runtime, id: string): void {
  watching(runtime).get(id)?.();
  watching(runtime).delete(id);
}

/** Whether two scenes are of one structure: the same object's, two frames of one run, or the same atoms in the same residues. */
function sameStructure(a: SceneDocument, b: SceneDocument): boolean {
  if (a.sites === b.sites || a.selectionRun !== undefined && a.selectionRun === b.selectionRun) return true;
  const [before, after] = [sitesOf(a), sitesOf(b)];
  if (before.length !== after.length || JSON.stringify(a.residues) !== JSON.stringify(b.residues)) return false;
  for (let site = 0; site < before.length; site += 1) if (before.symbol(site) !== after.symbol(site)) return false;
  return true;
}

/** `start` the feature now and with every later structure it fits, and `end` it before the next. */
export async function whileFits(runtime: Runtime, feature: Feature, start: () => Promise<void>, end: () => Promise<void>): Promise<void> {
  const store = useScene.of(runtime), run = runOf(runtime);
  let last: Promise<void> = Promise.resolve();
  const begin = (): Promise<void> => (feature.fits!(run) ? start() : Promise.resolve());
  const stop = store.subscribe(({ document }, { document: before }) => {
    if (document === before || sameStructure(before, document)) return;
    last = last.catch(() => {}).then(end).then(() => (isFitting(runtime, feature.id) ? begin() : undefined));
    last.catch((error) => console.error(error));
  });
  watching(runtime).set(feature.id, stop);
  onDispose(runtime, stop);
  try {
    await (last = begin());
  } catch (error) {
    stopFitting(runtime, feature.id);
    throw error;
  }
}
