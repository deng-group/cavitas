import { createStore } from "zustand/vanilla";
import { bootValue, onlyRuntime, paneSlot, paneStore, type Runtime } from "./runtime";
import { SURFACE_WIDTH, roomForSurfaces } from "./defaults";
import { ITEM_TIMEOUT, askPython as ask, requestId } from "../lib/pythonChannel";
import { viewerOpening } from "../link/protocol";
import { panesPage, type MemberOptions } from "../shell/protocol";
import type { SceneDocument, SelectionManifest, SelectionRow, StepDocument } from "../types";

/**
 * A set of structures somebody was handed, and which one is open.
 *
 * The cursor lives here rather than in the settings store for the same reason
 * the frame index does: the panel subscribes to the settings, and stepping a
 * list should redraw the scene and the strip, not every control in the panel.
 *
 * The manifest is read from its own page global rather than out of the scene
 * document, because it is not part of one scene: it holds a whole document per
 * member, one of which is the scene the page opened on.
 */

function read(runtime: Runtime): SelectionManifest | null {
  const raw = bootValue<SelectionManifest>(runtime, "__CAVITAS_SELECTION__");
  if (!raw || !Array.isArray(raw.items) || raw.items.length < 2) return null;
  if (!Array.isArray(raw.documents) || raw.documents.length !== raw.items.length) {
    console.error("cavitas: the selection carries a different number of documents than members");
    return null;
  }
  // A `null` is a member the page will ask for, not a broken one, so the list
  // has an entry per member either way and only some of them are filled.
  return raw;
}

/** The set this scene carries, or null for an ordinary single scene. */
export const selectionOf = paneSlot(read);

/** Whether there is a set to step through, which is what shows the strip. */
export function hasSelection(runtime: Runtime = onlyRuntime()): boolean {
  return selectionOf(runtime) !== null;
}

/**
 * Which member an index names, or nothing at all.
 *
 * **This is the one place that answers it.** Three things need to know — the
 * swap that puts a member on screen, the fetch that asks the session for one,
 * and the cavity search that asks it to search one — and each of them used to
 * work it out again from whatever was to hand. A press of Find asked for
 * `member 3` of a band whose members are frames, and the session answered "this
 * viewer is not showing a set of structures" to something it was plainly
 * showing. A rule kept in three heads is a rule two of them will get wrong.
 *
 * A single scene names nothing: there is no set and no index to name it with. A
 * packed set names nothing either, and that is the case worth stating — its
 * members ride as frames of one scene, so the page already holds every one of
 * them and the session holds no document for any of them.
 *
 * Do not confuse it with `framesInScene` in `state/frame-list.ts`, which asks
 * where the *playhead* lives. The two agree everywhere except a set whose
 * members are themselves sequences, where the playhead is inside the open
 * document and an index still names a member of the set.
 */
export function memberOf(set: { packed?: boolean } | null, index: number): number | null {
  return set && !set.packed ? index : null;
}

/** The same question, about the set this page carries. */
export function memberNamed(index: number, runtime: Runtime = onlyRuntime()): number | null {
  return memberOf(selectionOf(runtime), index);
}

/** One member's scene, when the page was handed it. */
export function documentAt(index: number, runtime: Runtime = onlyRuntime()): SceneDocument | null {
  return selectionOf(runtime)?.documents[index] ?? null;
}

/** The list as the page opens: a linked view's source list, or a fresh one. */
const opening = (runtime: Runtime) => bootValue(runtime, "__CAVITAS_LIBRARY__") ? undefined : viewerOpening()?.selection;

/**
 * The member the page opens on, which is the source's member in a linked view.
 *
 * Read by the scene store before React starts, so the first thing drawn is the
 * member the cursor names rather than the first member and then that one. It
 * matters for more than a flicker: swapping the scene clears everything filed
 * under a label, so a window that opened on member one and stepped to member
 * four would have thrown away the poses and marker settings it was sent for
 * member four — and then reported the cleared reading back to the notebook.
 */
export function openingMember(runtime: Runtime = onlyRuntime()): SceneDocument | null {
  return documentAt(opening(runtime)?.cursor ?? 0, runtime);
}

/**
 * One member's scene, fetched if the page was not handed it.
 *
 * A set of five to fifty rides in the page whole, and stepping it is instant.
 * A set of ten thousand would be two hundred megabytes, so the page carries
 * the list and asks for a structure when somebody opens one. That asking is
 * the same round trip the save dialog makes, over whichever channel this page
 * has: a POST to the port it was served from, or the notebook's own websocket.
 *
 * Fetched members are kept, because stepping back to one is the commonest
 * next thing anybody does.
 */
export async function fetchDocument(index: number, runtime: Runtime = onlyRuntime(),
  options: MemberOptions = { cellDamping: 1 }): Promise<SceneDocument> {
  // A host that hands members over itself (the app's run whose cell changes) is asked instead of Python, for every
  // frame, and what it hands over is not kept: its frames are drawn in the cell damped as the settings ask
  // (`lib/cell-damping.ts`) by the host that holds them all, so the frame the run opened on, as read, is not reused.
  const hosted = bootValue<(index: number, options?: MemberOptions) => Promise<SceneDocument>>(runtime, "__CAVITAS_MEMBER__");
  if (typeof hosted === "function") {
    if (memberNamed(index, runtime) === null) throw new Error("this page holds its structures as frames, so it has no member to ask for");
    return hosted(index, options);
  }
  const held = documentAt(index, runtime);
  if (held) return held;
  if (memberNamed(index, runtime) === null) {
    throw new Error("this page holds its structures as frames, so it has no member to ask for");
  }
  const answer = (await askPython({ id: requestId(), index }, ITEM_TIMEOUT, runtime)) as {
    ok?: boolean;
    error?: string;
    document?: SceneDocument;
  };
  if (!answer?.ok || !answer.document) {
    throw new Error(answer?.error || "the session did not answer");
  }
  const set = selectionOf(runtime);
  if (set) set.documents[index] = answer.document;
  return answer.document;
}

function askPython(payload: { id: string; index: number }, timeout: number, runtime: Runtime) {
  return ask("item", payload, timeout, runtime);
}

/** Every value name any member carries, in the order they were first seen. */
export function valueKeys(runtime: Runtime = onlyRuntime()): string[] {
  const seen = new Set<string>();
  for (const item of selectionOf(runtime)?.items ?? []) {
    for (const key of Object.keys(item.values)) seen.add(key);
  }
  return [...seen];
}

/**
 * Nothing here ranks a member, because the strip does not draw a number.
 *
 * It used to mark the smallest value as the worst one, which is true of a
 * clearance — a margin, a free radius, a contact distance — and false of
 * anything else a caller might hand over. An energy's smallest is its best. The
 * set arrives sorted by the value the query was about, so position in the list
 * is the ranking and there is nothing left to say in a row; the numbers
 * themselves stay in the manifest and go back to Python whole.
 */

/**
 * The list's width, in pixels: the panel's own, read from the panel's own
 * default rather than copied as a number.
 *
 * The two surfaces are a matched pair of edges around one scene, and a window
 * that opened with a 248px list against a 328px panel was a window built
 * crooked — the eye reads the narrower one as the lesser of the two, which is
 * the wrong thing to say about the navigation. It is also the width the content
 * wants: an identifier here is a content hash rather than a filename, and a
 * hash that has to be truncated cannot be checked against the one in the
 * notebook. Both edges are still dragged between the same limits.
 */
export const STRIP_WIDTH = SURFACE_WIDTH;

/** A step taken across the set: which members, and what the step did. */
export interface MemberStep {
  from: number;
  to: number;
  step: StepDocument;
}

interface SelectionState {
  cursor: number;
  open: boolean;
  width: number;
  /** Which member's scene is in flight, or null when none is. */
  loading: number | null;
  /** Which members could not be fetched, and what went wrong. */
  failed: Record<number, string>;
  /**
   * What the step onto the member on screen did, or null before any is taken.
   *
   * A set has steps and no playback, so this is where a member step's verdict
   * lives — the same place a sequence keeps its own, and read by the same row
   * of the panel. It is written by the viewport, which is what decides it; see
   * `viewer/step.ts`.
   */
  lastStep: MemberStep | null;
  reportStep(step: MemberStep | null): void;
  setCursor(cursor: number): void;
  /** Move the cursor, stopping at the ends rather than wrapping. */
  step(delta: number): void;
  setOpen(open: boolean): void;
  setWidth(width: number): void;
  setLoading(index: number | null): void;
  setFailed(index: number, reason: string): void;
  toggle(): void;
}

export const useSelection = paneStore((runtime) => {
  const count = selectionOf(runtime)?.items.length ?? 1;
  return createStore<SelectionState>((set) => ({
  cursor: opening(runtime)?.cursor ?? 0,
  // A set somebody handed you is what you arrived for, so the list opens with
  // it — but only where the window holds the list, the panel and the scene at
  // once. Below that both surfaces start closed together rather than one of
  // them taking the picture; see `roomForSurfaces`. A split page opens on its
  // scenes alone, every list and panel closed.
  open: opening(runtime)?.open ?? (hasSelection(runtime) && !panesPage(runtime) && roomForSurfaces(2, runtime)),
  width: opening(runtime)?.width ?? STRIP_WIDTH,
  loading: null,
  failed: {},
  lastStep: null,
  reportStep: (lastStep) => set({ lastStep }),
  setCursor: (cursor) => set({ cursor: Math.max(0, Math.min(count - 1, Math.trunc(cursor))) }),
  // A set is not a carousel. Looping back to the first member from the last
  // loses somebody's place in a conversation about which structures matter,
  // so the arrows disable at the ends instead.
  step: (delta) => set((state) => ({ cursor: Math.max(0, Math.min(count - 1, state.cursor + delta)) })),
  setOpen: (open) => set({ open }),
  setWidth: (width) => set({ width }),
  setLoading: (loading) => set({ loading }),
  setFailed: (index, reason) =>
    set((state) => ({ failed: { ...state.failed, [index]: reason }, loading: null })),
  toggle: () => set((state) => ({ open: !state.open })),
  }));
});

/** One member, or undefined past the end of the set. */
export function memberAt(index: number, runtime: Runtime = onlyRuntime()): SelectionRow | undefined {
  return selectionOf(runtime)?.items[index];
}
