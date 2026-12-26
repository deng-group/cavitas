/** What a hand changes about the cavities: one cavity's look, every marker's, or whether they are drawn at all. */
import type { SceneAccess, Settings } from "../../feature/public";
import type { CavityOverride } from "./document";

/** Whether a cavity's marker is on screen: its own choice, while the markers are drawn at all. What its eye and its tag say. */
export function markDrawn(settings: Settings, style: { hidden: boolean }): boolean {
  return settings.showCavities && !style.hidden;
}

/** Change how some cavities are marked, and draw the markers if they are off, so the change is seen. */
export function changeMarks(scene: SceneAccess, labels: readonly string[], values: CavityOverride): void {
  scene.update((state) => {
    const cavityOverrides = { ...state.cavityOverrides };
    for (const label of labels) cavityOverrides[label] = { ...cavityOverrides[label], ...values };
    return { cavityOverrides };
  });
  drawMarks(scene);
}

/** Change how every marker is painted, on the same terms. */
export function paintMarks(scene: SceneAccess, values: Partial<Settings>): void {
  scene.get().patch({ ...values, showCavities: true });
}

/** Give every marker one fill, in place of those set one by one. */
export function fillAll(scene: SceneAccess, cavityOpacity: number): void {
  scene.update((state) => ({ settings: { ...state.settings, cavityOpacity }, cavityOverrides: withoutOpacity(state.cavityOverrides) }));
  drawMarks(scene);
}

function withoutOpacity(overrides: Record<string, CavityOverride>): Record<string, CavityOverride> {
  const kept: Record<string, CavityOverride> = {};
  for (const [label, { opacity: _opacity, ...rest }] of Object.entries(overrides)) if (Object.keys(rest).length) kept[label] = rest;
  return kept;
}

/** Forget everything set for one cavity or one group. */
export const forgetByHand = (scene: SceneAccess): void => scene.update(() => ({ cavityOverrides: {} }));

/** Draw the markers if they are off. */
function drawMarks(scene: SceneAccess): void {
  const { settings, patch } = scene.get();
  if (!settings.showCavities) patch({ showCavities: true });
}
