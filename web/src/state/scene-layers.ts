/**
 * The layers worked out from the scene on screen, a viewer's own (`spec/engine/layers.md`, "Layers worked out from the
 * scene"): what a feature gave as a function is asked again for each scene and setting it is drawn with, and never saved.
 */
import { createStore } from "zustand/vanilla";
import type { Describe, SceneInputs, SceneLayer } from "../engine/scene-layers";
import { bootValue, paneSlot, paneStore, type Runtime } from "./runtime";
import { useScene } from "./store";

/** One such layer as it is drawn: its name, and what it holds. */
export interface DrawnLayer { id: string; layer: SceneLayer }

/** Changes when a layer comes, goes, is hidden, or says that what it reads elsewhere has moved. */
export const useSceneLayerRevision = paneStore(() => createStore<{ revision: number }>(() => ({ revision: 0 })));

/** How many scenes' answers are kept: the one on screen, and the same placed in its window. */
const KEPT = 4;

export const sceneLayersFor = paneSlot((runtime: Runtime) => {
  const described = new Map<string, Describe>(), hidden = new Set<string>(), failed = new WeakSet<Describe>();
  let answers: { inputs: SceneInputs; drawn: readonly DrawnLayer[] }[] = [];
  const changed = () => {
    answers = [];
    useSceneLayerRevision.of(runtime).setState(({ revision }) => ({ revision: revision + 1 }));
  };
  const ask = (describe: Describe, inputs: SceneInputs): SceneLayer | null => {
    try {
      return describe(inputs);
    } catch (error) {
      if (!failed.has(describe)) (bootValue<(error: unknown) => void>(runtime, "__CAVITAS_ERROR__") ?? console.error)(error);
      failed.add(describe);
      return null;
    }
  };
  const own = {
    set(id: string, describe: Describe) { described.set(id, describe); changed(); },
    remove(id: string) { hidden.delete(id); if (described.delete(id)) changed(); },
    /** What `id` reads beside the scene and the settings has changed. */
    refresh(id: string) { if (described.has(id)) changed(); },
    show(id: string, visible: boolean) { if (visible) hidden.delete(id); else hidden.add(id); changed(); },
    ids: () => [...described.keys()],
    visible: (id: string) => !hidden.has(id),
    /** Every layer drawn of the scene on screen. */
    now(): readonly DrawnLayer[] {
      const { document, settings } = useScene.of(runtime).getState();
      return own.of({ document, settings });
    },
    /** Every layer drawn of this scene under these settings, in the order they were given, with what is set by hand on screen when nothing else is. */
    of({ document, settings, overrides = useScene.of(runtime).getState().cavityOverrides }: Omit<SceneInputs, "overrides"> & Partial<SceneInputs>): readonly DrawnLayer[] {
      const known = answers.find((each) => each.inputs.document === document && each.inputs.settings === settings && each.inputs.overrides === overrides);
      if (known) return known.drawn;
      const drawn: DrawnLayer[] = [];
      for (const [id, describe] of described) {
        const layer = hidden.has(id) ? null : ask(describe, { document, settings, overrides });
        if (layer) drawn.push({ id, layer });
      }
      answers = [{ inputs: { document, settings, overrides }, drawn }, ...answers].slice(0, KEPT);
      return drawn;
    },
  };
  return own;
});

const numbered = new WeakMap<object, number>();
let last = 0;
/** One number for each object, for a key that changes when the object does. */
function numberOf(value: object | null | undefined): number {
  if (!value) return 0;
  let number = numbered.get(value);
  if (number === undefined) numbered.set(value, (number = ++last));
  return number;
}

/** What a picture's marks, or its regions, are drawn from, as one comparable string. */
export const layersKey = (drawn: readonly DrawnLayer[], part: "marks" | "regions"): string =>
  drawn.map(({ id, layer }) => `${id} ${numberOf(layer[part])} ${part === "marks" && layer.waiting ? 1 : 0}`).join("|");
