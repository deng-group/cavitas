import { documentAt, fetchDocument, memberNamed, useSelection } from "./selection";
import { useScene } from "./store";
import { cellDamping } from "../lib/cell-damping";
import { bootValue, onlyRuntime, paneSlot, type Runtime } from "./runtime";

/**
 * Putting one member of a set on screen, wherever the instruction came from.
 *
 * A person clicks a row, or a linked window is told the notebook has stepped
 * the list. Both mean the same thing and both have to do the same work, so it
 * lives here rather than in the strip that used to hold it: the link applies an
 * arriving cursor by calling this, which swaps the scene there and then, before
 * it writes the settings and poses that arrived describing that member. A swap
 * that happened a render later would land on top of them and clear them.
 *
 * A member the page was handed swaps in the same frame it was asked for. One it
 * was not is asked for, and the row says it is being asked for — which is what
 * the loading and error states are, rather than a theory about slow networks.
 */

/**
 * Which fetch is the current one. Stepping past a member while its scene is in
 * flight abandons it: the answer that arrives is for a row nobody is looking at
 * any more, and drawing it would step the set backwards under the pointer.
 */
const fetches = paneSlot(() => ({ awaited: 0, asked: "" }));

/** Whether the page's host hands over its members itself (`__CAVITAS_MEMBER__`). */
export function hostsMembers(runtime: Runtime = onlyRuntime()): boolean {
  return typeof bootValue(runtime, "__CAVITAS_MEMBER__") === "function";
}

export function showMember(index: number, runtime: Runtime = onlyRuntime()): void {
  const fetch = fetches(runtime);
  // An index that names no member has nothing to put on screen: a packed set
  // is already in the page, every member of it a frame, and the playhead is
  // what moves between them. So this is where that ends rather than three lines
  // down in a fetch for a document that was never built. `memberNamed` is the
  // one place that decides it; see `state/selection.ts`.
  if (memberNamed(index, runtime) === null) return;
  // A host that hands over a run's frames itself (the app's run whose cell changes) is asked for every frame, the one
  // the run opened on included: what it hands over is drawn in the damped cell the settings ask for (`lib/cell-damping.ts`),
  // and the frame the page opened on is the file's as read.
  const held = hostsMembers(runtime) ? null : documentAt(index, runtime);
  const damping = cellDamping(useScene.of(runtime).getState().settings);
  // A step says so twice, by the press and by the list following its cursor; the answer on its way serves both.
  const wanted = held ? "" : `${index} ${damping}`;
  if (wanted && fetch.asked === wanted) return;
  fetch.asked = wanted;
  fetch.awaited += 1;
  if (held) {
    const scene = useScene.of(runtime).getState();
    // The scene is swapped outright and never cross-faded: a dissolve between
    // two structures reads as one structure morphing, which is a false claim
    // about chemistry. Asking for the member already on screen does nothing at
    // all, because a swap clears everything filed under a label and the page
    // opens on the member its cursor names.
    if (held !== scene.document) scene.setDocument(held);
    return;
  }
  const asked = fetch.awaited;
  useSelection.of(runtime).getState().setLoading(index);
  // A host's frames are asked for in the damped cell the settings ask for (`lib/cell-damping.ts`).
  fetchDocument(index, runtime, { cellDamping: damping })
    .then((document) => {
      if (asked !== fetch.awaited) return;
      fetch.asked = "";
      useSelection.of(runtime).getState().setLoading(null);
      useScene.of(runtime).getState().setDocument(document);
    })
    .catch((failure: Error) => {
      if (asked !== fetch.awaited) return;
      fetch.asked = "";
      useSelection.of(runtime).getState().setFailed(index, failure.message);
    });
}
