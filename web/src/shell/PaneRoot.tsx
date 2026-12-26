import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { PaneScene } from "./PaneScene";
import { adaptiveChrome } from "../lib/color";
import { isLinkedView } from "../link/protocol";
import { createRuntime, disposeRuntime, libraryRuntime, windowRuntime, type Runtime } from "../state/runtime";
import type { Source } from "../library/types";
import { sharedCanvasFor, type SharedCanvas } from "../viewer/gl/shared";
import type { Rect } from "./layout";
import { disconnectPane } from "./conversation";
import { panesPage } from "./protocol";
import { useShell } from "./store";
import { holdOpeningFill } from "../state/opening-fill";

/** The page's own scene, which carries every pane's document. */
const runtime = () => windowRuntime();

/**
 * The page's one WebGL context, which every pane draws into (see
 * `viewer/gl/shared.ts`). Made before any pane's scene is built, since a pane
 * decides at its first renderer whether it has one.
 */
let canvas: SharedCanvas | null = null;

export function pageCanvas(): SharedCanvas | null {
  return canvas;
}
export function makePageCanvas(host: HTMLElement): SharedCanvas {
  canvas = sharedCanvasFor(host);
  return canvas;
}

/** Each pane's scene, made the first time the pane is drawn and kept. */
const paneScenes: Runtime[] = [];

/** Pane `index`'s scene, made now if it has not been; null on a page with no such pane. */
export function paneScene(index: number): Runtime | null {
  const pane = panesPage(runtime())?.panes[index];
  if (!pane || pane.closed || pane.loading) return null;
  if (!paneScenes[index]) {
    paneScenes[index] = createRuntime({
    ...(libraryRuntime(runtime()) ? { __CAVITAS_LIBRARY__: true,
      __CAVITAS_SOURCE__: (runtime().boot.__CAVITAS_SOURCES__ as Source[] | undefined)?.[index],
      __CAVITAS_ERROR__: runtime().boot.__CAVITAS_ERROR__,
      __CAVITAS_WORKER_FACTORY__: runtime().boot.__CAVITAS_WORKER_FACTORY__ } : {}),
    __CAVITAS_FEATURES__: runtime().boot.__CAVITAS_FEATURES__,
    __CAVITAS_TILES__: runtime().boot.__CAVITAS_TILES__,
    __CAVITAS_SCENE__: pane.scene,
    __CAVITAS_SELECTION__: pane.selection,
    __CAVITAS_MEMBER__: pane.member,
    __CAVITAS_PANE__: { index, at: pane.at, ...(isLinkedView() ? { linked: true } : {}) },
    });
    if (panesPage(runtime())?.workspace) holdOpeningFill(paneScenes[index]);
  }
  return paneScenes[index];
}

/** The panes whose scenes have been made, by index; a pane never drawn is missing. */
export function madePaneScenes(): (Runtime | undefined)[] {
  return paneScenes;
}

/**
 * Let a closed Workspace tab's scene go: off the page's canvas, its stores and workers released. Called once its
 * element has unmounted, so nothing of it reads a store after it is gone.
 */
function forgetPaneScene(index: number): void {
  const scene = paneScenes[index];
  if (!scene) return;
  paneScenes[index] = undefined as unknown as Runtime;
  disconnectPane(index);
  canvas?.forget(scene);
  disposeRuntime(scene);
}

/**
 * One pane: an element of this page holding a whole viewer's scene. It is
 * mounted the first time the pane is drawn, never moved in the document after
 * that, and never unmounted; the layout places it.
 */
export function PaneRoot({ index, rect, above = 0, shown, canvasReady }: { index: number; rect: Rect; above?: number; shown: boolean; canvasReady: boolean }) {
  // A pane put away costs nothing until it is first shown, or until Python
  // asks every pane for its state. Once made it stays.
  const loaded = useRef(false);
  const due = useShell((state) => !state.panes[index]?.loading && (state.shown[index] || state.asked || state.panes[index]?.woken === true));
  loaded.current ||= due;
  const scene = loaded.current ? paneScene(index) : null;
  // A pane is unmounted only when its Workspace tab closes; a split's never are.
  useEffect(() => () => {
    // PaneScene queues its independent root's unmount in this commit. Forget the canvas placement afterwards:
    // disposing its renderer first records a waiting placement, which would otherwise resurrect a closed pane.
    if (panesPage(runtime())?.panes[index]?.closed) queueMicrotask(() => queueMicrotask(() => forgetPaneScene(index)));
  }, [index]);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const title = useShell((state) => state.panes[index]?.title);
  // A pane wears its own light or dark, whatever the page's is.
  const ground = useShell((state) => state.panes[index]?.background ?? "#ffffff");
  const scheme = useMemo(() => adaptiveChrome(ground).appearance, [ground]);
  const { x, y, width, height } = rect;
  useLayoutEffect(() => {
    if (scene) canvas?.place(scene, shown ? { x, y, width, height, above } : null);
  }, [scene, shown, x, y, width, height, above, canvasReady]);
  return (
    <div
      ref={setHost}
      role="region"
      aria-label={title ? `Cavitas pane: ${title}` : `Cavitas pane ${index + 1}`}
      className="shell-pane"
      data-pane={index}
      onPointerDown={() => useShell.setState({ active: index })}
      onPointerEnter={() => useShell.setState({ active: index })}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        // A pane put away keeps the whole page as its box, and `visibility`
        // alone hides nothing a child sets visible again: an open panel's
        // card stood on the rightmost pane and took none of its clicks.
        visibility: shown ? "visible" : "hidden",
        contentVisibility: shown ? "visible" : "hidden",
        zIndex: shown ? 1 : 0,
        colorScheme: scheme,
      }}
    >
      {scene && host && canvasReady && <PaneScene scene={scene} host={host} />}
    </div>
  );
}
