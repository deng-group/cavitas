/** The mount's accepted layer descriptions, carried by its scene and transport. */
import { LayerSet } from "../engine/layers/set";
import { paneSlot, onDispose, bootValue, type Runtime } from "./runtime";
import { useScene } from "./store";
import { sitesOf } from "../document/sites";
import type { Source } from "../core/source-types";
import { SETTING_KEYS } from "../settings/schema";
import { pythonName } from "../settings/registry";
import { selectionOf } from "./selection";

export const layersFor = paneSlot((runtime: Runtime) => {
  const store = useScene.of(runtime);
  const set = new LayerSet(() => {
    const document = store.getState().document;
    return { sites: sitesOf(document).length, frames: Math.max(document.frames?.count ?? 1, selectionOf(runtime)?.items.length ?? 1),
      source: bootValue<Source>(runtime, "__CAVITAS_SOURCE__"), reservedSettings: SETTING_KEYS.map(pythonName) };
  });
  set.subscribe(() => {
    const document = store.getState().document;
    store.setState({ document: { ...document, layers: set.snapshot() } });
  });
  if (store.getState().document.layers) set.ready = set.replace(store.getState().document.layers!);
  void set.ready.catch(error => {
    const report = bootValue<(error: unknown) => void>(runtime, "__CAVITAS_ERROR__");
    if (report) report(error); else console.error(error);
  });
  onDispose(runtime, () => set.dispose());
  return set;
});
