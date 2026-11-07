/**
 * Moving the lattice box by hand, with the atoms following as fast as the scene
 * can rebuild.
 *
 * The box itself (the cell edges) follows every move: that is the frame layer
 * alone, a dozen segments. Re-placing the atoms in the new window is a rebuild
 * of the scene, which costs nothing on a small cell and about a second on a
 * hundred thousand sites. So a move is applied straight to `window` while the
 * last rebuild took under `LIVE_BUDGET_MS`; otherwise it is held as
 * `boxDraft`, drawn as the box only. A drag of a scene that rebuilds within
 * `FOLLOW_BUDGET_MS` re-places the atoms under the box once every rebuild, so
 * they follow the hand a few times a second; a slower one waits for the hand to
 * rest `REST_MS` or let go, since a rebuild started mid-drag freezes the drag
 * for as long as it takes.
 */
import type { Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import type { Mat3, Vec3 } from "../types";
import { fractionalOf } from "./origin";

/** A rebuild this quick keeps up with a drag, so the atoms move with the box. */
export const LIVE_BUDGET_MS = 40;
/** A rebuild this quick is worth starting mid-drag: the atoms catch up with the box several times a second. */
export const FOLLOW_BUDGET_MS = 250;
/** How long a hand must rest before a slower scene is re-placed under the box. */
export const REST_MS = 150;

const resting = new WeakMap<Runtime, number>();
const stopping = new WeakMap<Runtime, number>();

/** The box is moving now; with `held` false it counts as stopped once it has rested `REST_MS`. */
function moving(runtime: Runtime, held: boolean): void {
  const store = useScene.of(runtime);
  window.clearTimeout(stopping.get(runtime));
  if (!store.getState().boxMoving) store.setState({ boxMoving: true });
  if (!held) stopping.set(runtime, window.setTimeout(() => store.setState({ boxMoving: false }), REST_MS));
}

const following = new WeakMap<Runtime, number>();

/**
 * Move the box to `offset`. `held` is a drag still under the hand: on a slow
 * scene it is re-placed as `FOLLOW_BUDGET_MS` allows, or at release rather than for a rest, since a
 * pause mid-drag is not the hand letting go, and a rebuild started then would
 * freeze the drag for as long as the rebuild takes.
 */
export function slideBox(runtime: Runtime, offset: Vec3, held = false): void {
  const store = useScene.of(runtime);
  const state = store.getState();
  window.clearTimeout(resting.get(runtime));
  moving(runtime, held);
  if (state.rebuildMs <= LIVE_BUDGET_MS) {
    store.setState({ boxDraft: null });
    state.moveBox({ ...state.settings.window, offset });
    return;
  }
  store.setState({ boxDraft: offset });
  if (!held) {
    resting.set(runtime, window.setTimeout(() => settleBox(runtime), REST_MS));
    return;
  }
  // The box is drawn where the hand is first, then the atoms catch up with it.
  if (state.rebuildMs <= FOLLOW_BUDGET_MS && !following.get(runtime)) {
    following.set(runtime, window.requestAnimationFrame(() => {
      following.delete(runtime);
      settleBox(runtime);
    }));
  }
}

/** Apply a held move now: the hand let go, or the page is being left. */
export function settleBox(runtime: Runtime): void {
  window.clearTimeout(resting.get(runtime));
  const store = useScene.of(runtime);
  if (store.getState().boxMoving) moving(runtime, false);
  const { boxDraft, settings, moveBox } = store.getState();
  if (!boxDraft) return;
  store.setState({ boxDraft: null });
  moveBox({ ...settings.window, offset: boxDraft });
}

/**
 * The box offset a drag gives: the world displacement since it began, made
 * fractional and added to the offset it began at; `snap` rounds to 0.01 of a
 * cell. It is never wrapped back into a cell: a box half a cell along and one
 * half a cell back hold the same atoms but stand a cell apart on screen, and a
 * wrap mid-drag threw the box from one to the other under the hand.
 */
export function draggedOffset(start: Vec3, inverse: Mat3, world: Vec3, snap: boolean): Vec3 {
  const step = fractionalOf(inverse, world);
  return start.map((value, axis) => snapped(value + step[axis], snap)) as Vec3;
}

function snapped(value: number, snap: boolean): number {
  return snap ? Math.round(value * 100) / 100 : value;
}
