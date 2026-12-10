import { useEffect, useLayoutEffect, useMemo } from "react";
import { useScene } from "./state/store";
import { libraryRuntime, rootElement, useRuntime, viewWidth } from "./state/runtime";
import { Panel } from "./panels/Panel";
import { Strip } from "./panels/Strip";
import { TitleField } from "./panels/TitleField";
import { Notices } from "./ui/Notice";
import { Viewport } from "./viewer/Viewport";
import { useViewerHandle } from "./viewer/handle";
import { useAutoCavities } from "./state/cavities";
import { flushMemory } from "./state/memory";

import { frameIndex, playable, setFrame, togglePlay } from "./state/frame-list";
import { hasSelection, useSelection } from "./state/selection";
import { roomForSurfaces } from "./state/defaults";
import { adaptiveChrome } from "./lib/color";
import { followFullscreen, immersiveClasses, useImmersive } from "./state/immersive";
import { isCovering } from "./viewer/cover";
import { inPane, paneBootstrap } from "./shell/protocol";
import { useShell } from "./shell/store";
import { settleCut } from "./viewer/cut-turn";
import { settleBox } from "./viewer/box-slide";
import { typing } from "./ui/typing";

const PAGE_KEYS = new Set(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown", " ", "l"]);

/**
 * The whole application: one scene, with the surfaces that are not it on top.
 *
 * The canvas fills the window and everything else is laid over it, so the
 * picture is never cut into by chrome and opening or closing a surface does not
 * resize the canvas — which is what used to make the camera jump and the whole
 * scene re-render mid-animation.
 *
 * There are at most two of those surfaces and they take opposite edges, because
 * they do different jobs: the panel on the right is settings for the structure
 * on screen, the strip on the left is navigation across a set. Neither is
 * drawn for a page that has nothing to put in it.
 */
export function App() {
  const runtime = useRuntime();
  const handle = useViewerHandle();
  const background = useScene((state) => state.settings.background);
  const ground = useScene((state) => (state.settings.showBackground ? state.settings.background : "transparent"));
  const chrome = useMemo(() => adaptiveChrome(background), [background]);
  const immersive = useImmersive((state) => immersiveClasses(state));
  // A split's panes answer to their page's own quiet mode, which brings every pane's controls back together.
  const hoverChrome = useScene((state) => state.settings.chromeOnHover && state.settings.showChrome) && !inPane(runtime);
  // Mounted here rather than on the cavity tab: a scene is searched as it opens
  // whether or not anybody is looking at the tab that would say so.
  useAutoCavities();

  useEffect(() => {
    window.addEventListener("pagehide", flushMemory);
    return () => window.removeEventListener("pagehide", flushMemory);
  }, []);

  // Full screen, however it was asked for, is the scene-first mode. In a pane
  // it is the page's to decide, and the shell says so; see `shell/pane.ts`.
  useEffect(() => (inPane(runtime) || libraryRuntime(runtime) ? undefined : followFullscreen(runtime)), []);

  // The palette belongs to the document rather than this subtree. Tooltips,
  // the playback rate and the save dialog are portals under `body`; variables
  // placed on the React root would stop before reaching them. A layout effect
  // writes the complete material before paint, so changing the canvas never
  // leaves one frame with the old chrome over the new colour.
  useLayoutEffect(() => {
    const root = rootElement(runtime);
    const previousAppearance = root.dataset.chromeAppearance;
    const previousScheme = root.style.colorScheme;
    const previous = new Map<string, string>();
    root.dataset.chromeAppearance = chrome.appearance;
    root.style.colorScheme = chrome.appearance;
    // The canvas colour too: whatever shows behind the scene for a frame, while
    // the drawing buffer catches up with a host that just grew, is the scene's
    // own background rather than the theme's white.
    for (const [name, value] of Object.entries({ ...chrome.variables, "--color-canvas": ground })) {
      previous.set(name, root.style.getPropertyValue(name));
      root.style.setProperty(name, value);
    }
    return () => {
      if (previousAppearance === undefined) delete root.dataset.chromeAppearance;
      else root.dataset.chromeAppearance = previousAppearance;
      root.style.colorScheme = previousScheme;
      for (const [name, value] of previous) {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      }
    };
  }, [chrome.appearance, chrome.variables, ground]);

  // A window dragged narrower than the surfaces that are open have room for
  // gives the scene back rather than leaving the picture under a pane. They
  // close together, because below that width each of them is the whole window
  // and a viewer showing its controls and none of what they are for is the
  // failure `roomForSurfaces` exists to prevent. They are not reopened on the
  // way back out: widening the window must not undo a close somebody chose.
  useEffect(() => {
    let was = viewWidth(runtime);
    const onResize = () => {
      const width = viewWidth(runtime);
      // The width is what the surfaces cost room in, and it is read rather than
      // the event trusted: a phone hiding its address bar raises a resize on
      // every scroll, and a panel somebody had just opened must not close
      // under their thumb.
      if (width === was) return;
      was = width;
      const state = useScene.of(runtime).getState();
      // The surfaces that are actually standing on the picture, which is not
      // the same as the flags: a page carrying one structure draws no list
      // however its flag was left, and chrome turned off for a capture draws
      // neither. Counting a surface that is not there would close the one that
      // is at a width that had room for it.
      if (!state.settings.showChrome) return;
      const panel = state.settings.panelOpen;
      const list = hasSelection(runtime) && useSelection.of(runtime).getState().open;
      const open = (panel ? 1 : 0) + (list ? 1 : 0);
      if (!open || roomForSurfaces(open, runtime)) return;
      if (panel) state.patch({ panelOpen: false });
      if (list) useSelection.of(runtime).getState().setOpen(false);
    };
    // A pane is resized by its divider, which the window never hears.
    const paneResize = inPane(runtime) ? new ResizeObserver(onResize) : null;
    paneResize?.observe(rootElement(runtime));
    window.addEventListener("resize", onResize);
    return () => {
      paneResize?.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (libraryRuntime(runtime) && !rootElement(runtime).contains(rootElement(runtime).getRootNode() instanceof ShadowRoot ? (rootElement(runtime).getRootNode() as ShadowRoot).activeElement : document.activeElement)) return;
      // A shortcut must never fire while a value is being typed.
      if (typing(event)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      // A pane shares its page's window with the others: only the pane a hand
      // was last over takes its own keys, and the list's and the clock's keys
      // are the page's, which hears them itself.
      const pane = paneBootstrap(runtime);
      if (pane && (useShell.getState().active !== pane.index || PAGE_KEYS.has(event.key))) return;
      const state = useScene.of(runtime).getState();
      // Where a surface covers the viewer there is room for one, not two, so opening either closes the other.
      const cover = !inPane(runtime) && isCovering(runtime);
      switch (event.key) {
        case "p": {
          const open = !state.settings.panelOpen;
          state.patch({ panelOpen: open });
          if (open && cover) useSelection.of(runtime).getState().setOpen(false);
          break;
        }
        case "w": {
          // The scene's widgets, edited: the panel and the list shut and come back as they were (`spec/panel/widgets.md`).
          if (inPane(runtime) || !state.settings.showChrome) return;
          if (state.widgetEdit) {
            if (state.doneWidgets(true).strip) useSelection.of(runtime).getState().setOpen(true);
          } else {
            const strip = useSelection.of(runtime).getState();
            state.editWidgets(strip.open);
            strip.setOpen(false);
          }
          break;
        }
        case "l": {
          if (!hasSelection(runtime)) return;
          const open = !useSelection.of(runtime).getState().open;
          useSelection.of(runtime).getState().setOpen(open);
          if (open && cover) state.patch({ panelOpen: false });
          break;
        }
        case "ArrowLeft":
        case "ArrowUp":
        case "ArrowRight":
        case "ArrowDown": {
          // The previewer's own binding. It is safe because the window
          // handler above bails on any focused field, so a `NumberField`
          // keeps its arrows and the list gets them everywhere else.
          //
          // All four, because the list is read down and stepped across: the
          // strip stacks its members vertically while the arrows under its
          // header point left and right, and which pair a hand reaches for
          // depends on which of those two it was just looking at. Up is back
          // for the same reason the row above is the one before.
          if (!playable(runtime)) return;
          const back = event.key === "ArrowLeft" || event.key === "ArrowUp";
          // Clamped rather than wrapped: stepping by hand stops at the ends,
          // the way the arrows under the header do. Playing is what comes
          // round again.
          setFrame(frameIndex(runtime) + (back ? -1 : 1), runtime);
          break;
        }
        case " ": {
          if (!playable(runtime)) return;
          togglePlay(runtime);
          break;
        }
        case "f":
          handle?.fit(false);
          break;
        case "c":
          handle?.fit(true);
          break;
        case "x":
        case "y":
        case "z":
          handle?.preset(event.key);
          break;
        case "i":
          handle?.preset("iso");
          break;
        case "Escape": {
          // In a pane the full-screen mode is the page's, and so is leaving it;
          // a pane with no cavity page open to leave lets the page have Escape,
          // which is what a maximized pane is waiting for.
          if (pane && (useImmersive.of(runtime).getState().active || (state.focus === null && !state.boxPage && !state.cutPage))) return;
          if (useImmersive.of(runtime).getState().active) useImmersive.of(runtime).getState().toggle();
          else if (state.boxPage) {
            settleBox(runtime);
            state.leaveBox();
          }
          else if (state.cutPage) {
            settleCut(runtime);
            state.leaveCut();
          }
          else state.leaveCavity();
          break;
        }
        default:
          return;
      }
      event.preventDefault();
    };
    // Captured in a pane, so what it takes it takes before its page hears it.
    const capture = inPane(runtime);
    window.addEventListener("keydown", onKeyDown, capture);
    return () => window.removeEventListener("keydown", onKeyDown, capture);
  }, [handle]);

  return (
    <div
      className={`app-ground relative h-full w-full overflow-hidden bg-canvas ${immersive} ${hoverChrome ? "hover-chrome" : ""}`}
    >
      <Viewport />
      <TitleField />
      <Strip />
      <Panel />
      {/* Over everything, including the panel: what it says is about what was
          just pressed, wherever that was. In a split the page says it once. */}
      {!inPane(runtime) && <Notices />}
    </div>
  );
}
