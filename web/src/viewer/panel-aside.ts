import { rootOf, type Runtime } from "../state/runtime";
import { useDrawer } from "../state/drawer";
import { useScene } from "../state/store";
import { useSelection } from "../state/selection";
import { motionWanted, ease } from "./blend";
import { usableBand } from "./frame";
import type { Viewer } from "./gl/viewer";
import { lensAbove, lensBeside, lensBetween, NO_LENS, setFramesBesidePanel, type Lens } from "./lens";

/** How long the picture takes to move aside as the panel opens, and back as it closes. */
export const ASIDE_MS = 280;

/**
 * Keep the scene framed in the free space beside the open panel, or above it or the list where they are a drawer
 * (`frameBesidePanel`, `viewer/lens.ts`).
 *
 * Measured off the drawn surfaces after the panel has been laid out, a frame after anything that decides it changed:
 * the panel's width, the list's, a pane's free band and whether the panel is the whole viewer are facts about the page,
 * not the store. So it follows the store (the panel and the list opening, their widths, the chrome, the setting), the
 * viewer's own size and the canvas's (an iframe or a cell laid out after the first frame), and the viewer's
 * `data-cover` and `data-drawer` (`viewer/cover.ts`), which can turn off with nothing else changing; a panel that covers
 * the viewer moves nothing, and a drawer carries the picture with it while it is dragged. Opening and closing glide over `ASIDE_MS`; a resize, a cover change, a dragged width and the first
 * measurement jump, since nothing about them is a movement a person made. Returns the way to stop.
 */
export function watchPanelAside(runtime: Runtime, viewer: Viewer): () => void {
  const canvas = viewer.getCanvas();
  const root = rootOf(canvas);
  let glide = 0;
  let measuring = 0;
  let measured = false;

  const target = (): Lens => {
    const settings = useScene.of(runtime).getState().settings;
    setFramesBesidePanel(canvas, settings.frameBesidePanel);
    if (!settings.frameBesidePanel || root.hasAttribute("data-cover")) return NO_LENS;
    const panel = root.querySelector<HTMLElement>(".panel-frame-open .panel-pane")?.getBoundingClientRect();
    const box = canvas.getBoundingClientRect();
    const inDrawer = root.hasAttribute("data-drawer");
    const { foot } = useDrawer.of(runtime).getState();
    if (inDrawer || foot > 0) {
      const drawer = inDrawer ? panel ?? root.querySelector<HTMLElement>(".strip-frame-open .strip-pane")?.getBoundingClientRect() : undefined;
      const tops: number[] = [];
      if (drawer) tops.push(drawer.top);
      if (foot > 0) tops.push(box.bottom - foot);
      return lensAbove(box, tops.length ? Math.min(...tops) : null);
    }
    return lensBeside(box, usableBand(canvas), panel ? panel.left : null);
  };

  const moveTo = (next: Lens, gliding: boolean): void => {
    window.cancelAnimationFrame(glide);
    const from = viewer.lens();
    if (from.scale === next.scale && from.x === next.x && from.y === next.y) return;
    if (!gliding || !motionWanted()) {
      viewer.setLens(next);
      return;
    }
    const began = performance.now();
    const step = (now: number): void => {
      const phase = Math.min(1, (now - began) / ASIDE_MS);
      viewer.setLens(lensBetween(from, next, ease(phase)));
      if (phase < 1) glide = window.requestAnimationFrame(step);
    };
    glide = window.requestAnimationFrame(step);
  };

  const measure = (gliding: boolean): void => {
    window.cancelAnimationFrame(measuring);
    measuring = window.requestAnimationFrame(() => {
      moveTo(target(), gliding && measured);
      measured = true;
    });
  };

  // Before the first framing: the band it is fitted to leaves the panel out while the lens carries it.
  setFramesBesidePanel(canvas, useScene.of(runtime).getState().settings.frameBesidePanel);
  measure(false);
  const stopScene = useScene.of(runtime).subscribe((now, before) => {
    const was = before.settings, is = now.settings;
    if (is.panelOpen !== was.panelOpen || is.showChrome !== was.showChrome || is.frameBesidePanel !== was.frameBesidePanel) measure(true);
    else if (is.panelWidth !== was.panelWidth) measure(false);
  });
  const stopList = useSelection.of(runtime).subscribe((now, before) => {
    if (now.open !== before.open) measure(true);
    else if (now.width !== before.width) measure(false);
  });
  const stopDrawer = useDrawer.of(runtime).subscribe((now, before) => {
    if (now.held !== before.held || now.share !== before.share) measure(false);
    else if (now.foot !== before.foot) measure(now.foot === 0 || before.foot === 0);
  });
  const sizes = new ResizeObserver(() => measure(false));
  sizes.observe(canvas);
  sizes.observe(root);
  const cover = new MutationObserver(() => measure(false));
  cover.observe(root, { attributes: true, attributeFilter: ["data-cover", "data-drawer"] });
  return () => {
    window.cancelAnimationFrame(glide);
    window.cancelAnimationFrame(measuring);
    sizes.disconnect();
    cover.disconnect();
    stopScene();
    stopList();
    stopDrawer();
  };
}
