import { addFeature, checkFeature, removeFeature } from "../feature/registry";
import type { Feature, Features } from "../feature/types";
import type { Runtime } from "../state/runtime";
import { madePaneScenes } from "./PaneRoot";

/** The features of every pane of this page: `features` is what a pane drawn later starts with, and `started` the scenes that have started theirs. */
export function paneFeatures(features: Feature[], started: () => Iterable<Runtime>): Features {
  const held: Features = {
    async add(feature) {
      const { id } = feature;
      if (features.some((each) => each.id === id)) throw new Error(`cavitas: ${feature.name} (${id}) is already running here`);
      checkFeature(feature);
      features.push(feature);
      try {
        await Promise.all([...started()].map((scene) => addFeature(scene, feature)));
      } catch (error) {
        await held.remove(id);
        throw error;
      }
    },
    async remove(id) {
      const at = features.findIndex((each) => each.id === id);
      if (at >= 0) features.splice(at, 1);
      await Promise.all(madePaneScenes().filter((scene) => scene !== undefined).map((scene) => removeFeature(scene, id)));
    },
  };
  return held;
}
