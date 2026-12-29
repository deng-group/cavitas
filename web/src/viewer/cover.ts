import { onDispose, rootElement, type Runtime } from "../state/runtime";
import { useDrawer } from "../state/drawer";
import { useScene } from "../state/store";
import { useSelection } from "../state/selection";
import { DRAWER_SCENE_LEAST, drawerHeight, fitOf } from "./cover-rule";

/** Write this scene's drawer on its root: its height as `--drawer-h`, and `data-drawer-tall` where little of the scene is left above it. */
export function placeDrawer(runtime: Runtime): void {
  const root = rootElement(runtime);
  const { on, share, held } = useDrawer.of(runtime).getState();
  root.toggleAttribute("data-drawer", on);
  if (!on) {
    root.style.removeProperty("--drawer-h");
    root.removeAttribute("data-drawer-tall");
    return;
  }
  const height = held ?? drawerHeight(root.clientHeight, share);
  root.style.setProperty("--drawer-h", `${height}px`);
  root.toggleAttribute("data-drawer-tall", root.clientHeight - height < DRAWER_SCENE_LEAST);
}

/**
 * Mark a lone viewer's root with how its panel and list open (`fitOf`): `data-drawer` as a drawer along its foot, `--drawer-h` tall, `data-cover` as the whole viewer, neither as floating cards.
 *
 * Measured on the viewer, not the window: a viewer drawn in a card, a cell or another page's element is as large as its own box, however large the window around it, and a library mount draws in a shadow root, where a rule on `html` never matches. A split's panes say the same of themselves (`measureRoom` in `shell/pane.ts`).
 */
export function watchCover(runtime: Runtime): void {
  const root = rootElement(runtime);
  const drawer = useDrawer.of(runtime);
  const measure = () => {
    const cardWidth = Math.max(useScene.of(runtime).getState().settings.panelWidth, useSelection.of(runtime).getState().width);
    const fit = fitOf(root.clientWidth, root.clientHeight, cardWidth);
    const on = fit === "drawer";
    if (drawer.getState().on !== on) drawer.getState().setOn(on);
    placeDrawer(runtime);
    root.toggleAttribute("data-cover", fit === "whole");
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  const stopDrawer = drawer.subscribe(() => placeDrawer(runtime));
  const stopScene = useScene.of(runtime).subscribe((now, before) => {
    if (now.settings.panelWidth !== before.settings.panelWidth) measure();
  });
  const stopSelection = useSelection.of(runtime).subscribe((now, before) => {
    if (now.width !== before.width) measure();
  });
  onDispose(runtime, () => {
    observer.disconnect();
    stopDrawer();
    stopScene();
    stopSelection();
    for (const name of ["data-cover", "data-drawer", "data-drawer-tall"]) root.removeAttribute(name);
    root.style.removeProperty("--drawer-h");
  });
}

/** Whether this viewer has room for one surface at a time, a drawer or the whole viewer, so opening one shuts the other. */
export function isCovering(runtime: Runtime): boolean {
  const root = rootElement(runtime);
  return root.hasAttribute("data-cover") || root.hasAttribute("data-drawer");
}
