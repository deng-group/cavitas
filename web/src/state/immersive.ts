import { onlyRuntime, paneStore, paneSlot, onDispose, type Runtime } from "./runtime";
import { createStore } from "zustand/vanilla";
import { inPane } from "../shell/protocol";

/**
 * The quiet, scene-first reading mode a viewer takes in full screen.
 *
 * Entered by the viewer's own full-screen control and by the browser's own full
 * screen alike (F11, the menu), since both are somebody asking for the picture
 * and nothing else. On entry the controls stay long enough to be seen going,
 * then fade; a pointer that reaches any edge of the screen brings them back,
 * and they fade again a moment after it leaves. The cursor goes the same way
 * over the picture. A split page runs this once, in its shell, and tells its
 * panes; see `shell/pane.ts`.
 */

interface ImmersiveState {
  /** Whether the viewer is in its quiet, scene-first reading mode. */
  active: boolean;
  /** Whether the controls are showing. */
  revealed: boolean;
  /** Whether the pointer has rested long enough over the picture to be hidden. */
  cursorHidden: boolean;
  toggle(): void;
  reveal(): void;
  conceal(): void;
}

/** How near an edge of the window the pointer brings the controls back, in pixels. */
export const EDGE_ZONE = 128;
/** How long the controls and the cursor stay after the pointer last asked for them. */
export const LINGER = 1800;

const timers = paneSlot(() => ({ conceal: 0, cursor: 0 }));
export const useImmersive = paneStore((runtime) => {
  const store = createStore<ImmersiveState>((set) => ({
    active: false, revealed: false, cursorHidden: false,
    toggle: () => set((state) => ({ active: !state.active })),
    reveal: () => set({ revealed: true }), conceal: () => set({ revealed: false }),
  }));
  onDispose(runtime, store.subscribe((state, previous) => {
    if (state.active === previous.active || inPane(runtime)) return;
    const timer = timers(runtime);
    window.clearTimeout(timer.conceal);
    window.clearTimeout(timer.cursor);
    timer.conceal = 0;
    store.setState({ revealed: state.active, cursorHidden: false });
    if (state.active) { concealLater(runtime); hideCursorLater(runtime); }
  }));
  onDispose(runtime, () => {
    window.clearTimeout(timers(runtime).conceal);
    window.clearTimeout(timers(runtime).cursor);
  });
  return store;
});
function concealLater(runtime: Runtime): void {
  const timer = timers(runtime);
  window.clearTimeout(timer.conceal);
  timer.conceal = window.setTimeout(() => {
    timer.conceal = 0;
    useImmersive.of(runtime).setState({ revealed: false });
  }, LINGER);
}
function hideCursorLater(runtime: Runtime): void {
  const timer = timers(runtime);
  window.clearTimeout(timer.cursor);
  timer.cursor = window.setTimeout(() => useImmersive.of(runtime).setState({ cursorHidden: true }), LINGER);
}

/**
 * The pointer is at `x, y` in the window's own pixels; `onSurface` when it is
 * over an open panel, which is somewhere the controls are being used.
 */
export function pointerAt(x: number, y: number, onSurface = false, width = window.innerWidth,
  height = window.innerHeight, runtime: Runtime = onlyRuntime()): void {
  const timer = timers(runtime);
  const state = useImmersive.of(runtime).getState();
  if (!state.active) return;
  if (state.cursorHidden) useImmersive.of(runtime).setState({ cursorHidden: false });
  hideCursorLater(runtime);
  const edge = x <= EDGE_ZONE || x >= width - EDGE_ZONE || y <= EDGE_ZONE || y >= height - EDGE_ZONE;
  if (edge || onSurface) {
    window.clearTimeout(timer.conceal);
    timer.conceal = 0;
    if (!state.revealed) useImmersive.of(runtime).setState({ revealed: true });
  } else if (state.revealed && !timer.conceal) {
    concealLater(runtime);
  }
}

/** Whether the pointer's target is an open panel or list. */
export function onOpenSurface(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(".panel-frame-open, .strip-frame-open"));
}

/**
 * Whether this window is being shown full screen, by whatever asked.
 *
 * The Fullscreen API says so for a document that asked itself. The browser's
 * own full screen says nothing through that API, and answers the
 * `display-mode` query instead. A window inside a notebook is never full
 * screen by that reading, however the notebook itself is shown. A window the
 * size of the screen is not taken for one: a headless browser and a maximised
 * window without toolbars are both that size.
 */
export function isFullscreen(): boolean {
  if (document.fullscreenElement) return true;
  return window.self === window.top && Boolean(window.matchMedia?.("(display-mode: fullscreen)").matches);
}

/**
 * Keep the mode in step with full screen, and follow the pointer, in this
 * window. Returns the way to stop. Only its changes are followed, so a mode
 * entered by hand without full screen is left alone until full screen changes.
 */
export function followFullscreen(runtime: Runtime = onlyRuntime()): () => void {
  let was = false;
  const check = () => {
    const now = isFullscreen();
    if (now === was) return;
    was = now;
    if (now !== useImmersive.of(runtime).getState().active) useImmersive.of(runtime).getState().toggle();
  };
  const onPointer = (event: PointerEvent) => pointerAt(event.clientX, event.clientY, onOpenSurface(event.target), window.innerWidth, window.innerHeight, runtime);
  const query = window.matchMedia?.("(display-mode: fullscreen)");
  document.addEventListener("fullscreenchange", check);
  query?.addEventListener?.("change", check);
  // Captured, so a drag the canvas keeps to itself still reaches the mode.
  window.addEventListener("pointermove", onPointer, true);
  window.addEventListener("pointerdown", onPointer, true);
  check();
  return () => {
    document.removeEventListener("fullscreenchange", check);
    query?.removeEventListener?.("change", check);
    window.removeEventListener("pointermove", onPointer, true);
    window.removeEventListener("pointerdown", onPointer, true);
  };
}

/** The classes a root carries for the mode, which `styles.css` reads. */
export function immersiveClasses(state: Pick<ImmersiveState, "active" | "revealed" | "cursorHidden">): string {
  if (!state.active) return "";
  return `immersive-mode ${state.revealed ? "immersive-revealed" : ""} ${state.cursorHidden ? "immersive-cursor-hidden" : ""}`;
}
