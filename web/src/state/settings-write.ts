import { useScene } from "./store";
import { SettingsSchema, type Settings } from "../settings/schema";
import { forgetEverything } from "./memory";
import { libraryRuntime, type Runtime } from "./runtime";

/** Search and reset take the same semantic route as the app controls. */
export function writeSetting<K extends keyof Settings>(runtime: Runtime, key: K, value: unknown): void {
  const result = SettingsSchema.shape[key].safeParse(value);
  if (!result.success) return;
  const state = useScene.of(runtime).getState();
  if (key === "cavityOpacity") { state.setCavityOpacity(result.data as number); return; }
  if (key === "rememberSettings" && result.data === false && !libraryRuntime(runtime)) forgetEverything();
  if (key === "cavityStyle") { state.patch({ cavityStyle: result.data as Settings["cavityStyle"], cavityHidesBehind: null }); return; }
  if (key === "showPanelToggle") {
    state.patch({ showPanelToggle: result.data as boolean, panelOpen: state.settings.panelOpen || !result.data }); return;
  }
  state.patch({ [key]: result.data });
}
