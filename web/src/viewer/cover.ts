import { onDispose, rootElement, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { useSelection } from "../state/selection";
import { covers } from "./cover-rule";

/**
 * Mark a lone viewer's root `data-cover` while its panel and list open as the whole viewer (`covers`).
 *
 * Measured on the viewer, not the window: a viewer drawn in a card, a cell or another page's element is as large as its own box, however large the window around it, and a library mount draws in a shadow root, where a rule on `html` never matches. A split's panes say the same of themselves (`measureRoom` in `shell/pane.ts`).
 */
export function watchCover(runtime: Runtime): void {
  const root = rootElement(runtime);
  const measure = () => {
    const cardWidth = Math.max(useScene.of(runtime).getState().settings.panelWidth, useSelection.of(runtime).getState().width);
    root.toggleAttribute("data-cover", covers(root.clientWidth, root.clientHeight, cardWidth));
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(root);
  const stopScene = useScene.of(runtime).subscribe((now, before) => {
    if (now.settings.panelWidth !== before.settings.panelWidth) measure();
  });
  const stopSelection = useSelection.of(runtime).subscribe((now, before) => {
    if (now.width !== before.width) measure();
  });
  onDispose(runtime, () => {
    observer.disconnect();
    stopScene();
    stopSelection();
    root.removeAttribute("data-cover");
  });
}

/** Whether this viewer opens its panel and its list as the whole viewer. */
export function isCovering(runtime: Runtime): boolean {
  return rootElement(runtime).hasAttribute("data-cover");
}
