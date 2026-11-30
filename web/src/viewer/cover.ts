import { onDispose, rootElement, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { useSelection } from "../state/selection";

/** The share of the viewer's width a floating card (the panel, or the list) may take; a wider card covers the viewer. */
export const CARD_SHARE_OF_WIDTH = 0.45;

/** The share of the viewer's height a floating card may need; a taller need covers the viewer. */
export const CARD_SHARE_OF_HEIGHT = 0.85;

/** The height a floating card needs: the panel's home, its header, four rows of sections and the frame card's button, within the inset. */
export const CARD_HEIGHT = 362;

/**
 * Whether a viewer `width` by `height` pixels opens its panel and its list as the whole viewer rather than as floating cards `cardWidth` wide.
 *
 * A surface is a floating card or the whole viewer, never in between: a card that would take more than `CARD_SHARE_OF_WIDTH` of the width, or need more than `CARD_SHARE_OF_HEIGHT` of the height, covers the viewer instead.
 */
export function covers(width: number, height: number, cardWidth: number): boolean {
  if (width <= 0 || height <= 0) return false;
  return cardWidth > width * CARD_SHARE_OF_WIDTH || CARD_HEIGHT > height * CARD_SHARE_OF_HEIGHT;
}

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
