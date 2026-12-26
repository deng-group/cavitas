/** The features of a page Python wrote, started once its viewer stands (`spec/engine/extensions.md`). */
import { pythonChannel } from "../lib/pythonChannel";
import { madePaneScenes } from "../shell/PaneRoot";
import { paneFeatures } from "../shell/pane-features";
import { bootValue, type Runtime } from "../state/runtime";
import { notifyFailure } from "../ui/Notice";
import { runInstalled, starting } from "./installed";
import { pageProvider, type CarriedFeature } from "./page-provider";
import { addFeature, removeFeature } from "./registry";
import type { Feature } from "./types";

export function startPageFeatures(runtime: Runtime, split: boolean): void {
  const carried = bootValue<CarriedFeature[]>(runtime, "__CAVITAS_PAGE_FEATURES__") ?? [];
  if (!carried.length && pythonChannel() === null) return;
  const into = split
    ? paneFeatures(paneStart(runtime), () => madePaneScenes().filter((scene) => scene !== undefined))
    : { add: (feature: Feature) => addFeature(runtime, feature), remove: (id: string) => removeFeature(runtime, id) };
  const tell = (message: string) => notifyFailure(message, runtime);
  starting(runInstalled(pageProvider(carried, runtime), into, tell).sync().catch((error: Error) => tell(error.message)));
}

/** What every pane of a split page starts with, kept where a pane drawn later reads it. */
function paneStart(runtime: Runtime): Feature[] {
  const boot = runtime.boot as Record<string, unknown>;
  return (boot.__CAVITAS_FEATURES__ = [...(boot.__CAVITAS_FEATURES__ as Feature[] | undefined ?? [])]) as Feature[];
}
