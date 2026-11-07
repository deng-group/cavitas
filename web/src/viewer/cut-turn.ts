/**
 * Setting the cut plane by hand: a field, a slider, a drag in the viewer that
 * turns it, "Face the screen" and Flip (`spec/rendering/cut-plane.md`).
 *
 * As the box does (`viewer/box-slide.ts`), a change is applied to `cut` at once
 * while the last rebuild took under `LIVE_BUDGET_MS`; on a larger scene it is
 * held as `cutDraft`, the sheet alone drawn there, and the atoms are cut again
 * as often as `FOLLOW_BUDGET_MS` allows during a drag, or once the hand rests.
 */
import type { Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import type { Cell, Vec3 } from "../types";
import { FOLLOW_BUDGET_MS, LIVE_BUDGET_MS, REST_MS } from "./box-slide";
import type { BoxDrag } from "./controls";
import { hklOf, planeOf, snappedHkl, turned, type CutSettings } from "./cut-plane";
import { rotate } from "./pivot";

const resting = new WeakMap<Runtime, number>();
const following = new WeakMap<Runtime, number>();

/** Set the plane; `held` is a drag still under the hand. */
export function setCut(runtime: Runtime, cut: CutSettings, held = false): void {
  const store = useScene.of(runtime);
  const state = store.getState();
  window.clearTimeout(resting.get(runtime));
  if (state.rebuildMs <= LIVE_BUDGET_MS) {
    store.setState({ cutDraft: null });
    state.patch({ cut });
    return;
  }
  store.setState({ cutDraft: cut });
  if (!held) {
    resting.set(runtime, window.setTimeout(() => settleCut(runtime), REST_MS));
    return;
  }
  if (state.rebuildMs <= FOLLOW_BUDGET_MS && !following.get(runtime)) {
    following.set(runtime, window.requestAnimationFrame(() => {
      following.delete(runtime);
      settleCut(runtime);
    }));
  }
}

/** Apply a held plane now: the hand let go, or the page is being left. */
export function settleCut(runtime: Runtime): void {
  window.clearTimeout(resting.get(runtime));
  const store = useScene.of(runtime);
  const { cutDraft, patch } = store.getState();
  if (!cutDraft) return;
  store.setState({ cutDraft: null });
  patch({ cut: cutDraft });
}

/** The plane as the page holds it now, a held draft included. */
export function currentCut(runtime: Runtime): CutSettings | null {
  const state = useScene.of(runtime).getState();
  return state.cutDraft ?? state.settings.cut;
}

/** The plane through the same point as `cut`'s nearest the box centre, with its normal along `normal`. */
function cutAlong(runtime: Runtime, cut: CutSettings, cells: readonly Cell[], normal: Vec3, snap: boolean): CutSettings {
  const { document, settings } = useScene.of(runtime).getState();
  const plane = planeOf(document.lattice, { cut, window: settings.window }, cells)!;
  const hkl = snap ? snappedHkl(document.lattice, normal) : hklOf(document.lattice.matrix, normal);
  const exact = planeOf(document.lattice, { cut: { hkl, distance: 0 }, window: settings.window }, cells)!.normal;
  const along = (plane.point[0] - plane.centre[0]) * exact[0] + (plane.point[1] - plane.centre[1]) * exact[1] +
    (plane.point[2] - plane.centre[2]) * exact[2];
  return { hkl, distance: Math.round(along * 1000) / 1000 + 0 };
}

/** The camera's direction from the scene, in the structure's own frame. */
function towardCamera(view: readonly number[]): Vec3 {
  return rotate(view.slice(4, 8), [0, 0, 1], true);
}

/** "Face the screen": the normal at the camera, through the same point, so the half nearer the eye is cut away. */
export function facingCut(runtime: Runtime, view: readonly number[], cells: readonly Cell[]): CutSettings | null {
  const cut = currentCut(runtime);
  return cut && cells.length ? cutAlong(runtime, cut, cells, towardCamera(view), false) : null;
}

/** Flip: the other side hidden, by the same plane. */
export function flippedCut(cut: CutSettings): CutSettings {
  return { hkl: cut.hkl.map((index) => -index + 0) as Vec3, distance: -cut.distance + 0 };
}

/**
 * While the Cut plane page is open, the drag that turns the plane, as a
 * trackball about its point nearest the box centre: the drag in the plane of
 * the screen turns the normal about the screen axis square to it, the box's
 * half diagonal on screen one radian. Shift snaps to low indices.
 */
export function cutTurner(runtime: Runtime, view: readonly number[], cells: readonly Cell[]): BoxDrag | null {
  const state = useScene.of(runtime).getState();
  const start = currentCut(runtime);
  if (!state.cutPage || !start || !cells.length) return null;
  const plane = planeOf(state.document.lattice, { cut: start, window: state.settings.window }, cells)!;
  const [low, high] = [plane.corners[0], plane.corners[7]];
  const radius = Math.max(Math.hypot(high[0] - low[0], high[1] - low[1], high[2] - low[2]) / 2, 1e-6);
  const toward = towardCamera(view);
  let frame = 0;
  let next = start;
  return {
    move(world, snap) {
      const axis: Vec3 = [
        toward[1] * world[2] - toward[2] * world[1],
        toward[2] * world[0] - toward[0] * world[2],
        toward[0] * world[1] - toward[1] * world[0],
      ];
      const length = Math.hypot(...world);
      const normal = length > 1e-9 ? turned(plane.normal, axis, length / radius) : plane.normal;
      next = cutAlong(runtime, start, cells, normal, snap);
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        setCut(runtime, next, true);
      });
    },
    end() {
      window.cancelAnimationFrame(frame);
      frame = 0;
      setCut(runtime, next, true);
      settleCut(runtime);
    },
  };
}
