import { createStore } from "zustand/vanilla";
import { HOME_FRAME, type CameraFrame } from "../viewer/frame";
import { viewerOpening } from "../link/protocol";
import { paneStore, bootValue } from "./runtime";

/**
 * The live camera, kept apart from the rest of the scene settings.
 *
 * Every other setting changes when someone decides it should. The camera
 * changes on every frame of every drag, and putting it in the settings store
 * would re-render the whole panel — four tabs, a list of cavities, a pose
 * editor per guest — sixty times a second for the length of a gesture. Its own
 * store means the six fields that show it are the only thing that re-renders.
 *
 * Nothing here writes to the viewer. The viewport reports what the camera did,
 * and the fields ask the viewport to move it; keeping the two directions apart
 * is what stops a report and a write chasing one another round a loop.
 */
interface CameraState {
  frame: CameraFrame;
  /** Whether the scene has been framed, and the numbers therefore mean anything. */
  ready: boolean;
  /** What was asked of the camera before the scene was framed; the framing carries it out (`viewer/viewport-rebuild.tsx`). */
  asked: Partial<CameraFrame> | null;
  ask(values: Partial<CameraFrame>): void;
  report(frame: CameraFrame): void;
  forget(): void;
}

/**
 * A linked window opens turned as its source is, and framed as its own canvas
 * needs: the turn is the only part of the camera the link carries, and the
 * offset and zoom below are what `Fit All` will put there a moment later. See
 * `LinkedCamera` in `link/protocol.ts` for why the other two stay at home.
 */


export const useCamera = paneStore((runtime) => {
  const linkedOpening = bootValue(runtime, "__CAVITAS_LIBRARY__") ? undefined : viewerOpening()?.camera;
  return createStore<CameraState>((set) => ({
  frame: linkedOpening ? { ...HOME_FRAME, angles: linkedOpening.angles } : HOME_FRAME,
  ready: linkedOpening !== undefined,
  asked: null,
  ask: (values) => set((state) => ({ asked: { ...state.asked, ...values } })),
  report: (frame) => set({ frame, ready: true }),
  forget: () => set({ frame: HOME_FRAME, ready: false }),
}));
});
