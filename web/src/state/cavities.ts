import { useEffect } from "react";
import { createStore } from "zustand/vanilla";
import { paneSlot, paneStore, useRuntime, type Runtime } from "./runtime";
import { SEARCH_TIMEOUT, askPython, pythonChannel, requestId } from "../lib/pythonChannel";
import { publishDocument } from "../link/sync";
import { clearNotice, notify, notifyFailure } from "../ui/Notice";
import { memberNamed, selectionOf, useSelection } from "./selection";
import { useScene } from "./store";
import type { CavityTrackDocument, SceneDocument } from "../types";

/**
 * Asking the session for the cavities of the structure on screen.
 *
 * A scene arrives with its cavities or without them, and without them there is
 * nothing on this page that can produce any: the document carries coordinates,
 * and a cavity search is geometry over the structure those coordinates came
 * from. So the page asks, over the same channel the save dialog and the member
 * strip already use, and swaps in the scene that comes back.
 *
 * The whole scene rather than a list of markers, because that is what the
 * answer is. A molecule the structure arrived with is named for the cavity it
 * sits in, and which cavity that is is what the search has just decided — so a
 * document built without cavities cannot have them laid over it afterwards.
 *
 * The search is offered only where Python can be reached. A page written to
 * disk, or one a notebook exported without a kernel behind it, has no session
 * to ask and says so by not offering.
 *
 * What comes back is kept in three places, because there are three copies of
 * this scene and a search in one of them is about all three. The page swaps it
 * in; the session that ran it keeps it as the viewer's own document, so the
 * notebook's `cavities` and everything built from them are the scene on screen;
 * and the linked window — or the notebook frame the linked window was opened
 * from — is sent it, because it is drawing the same structure and cannot search
 * on its own behalf without searching it twice.
 */

interface CavitySearch {
  /** Whether a search is in flight; the panel disables its own button on it. */
  running: boolean;
  /** Why the last search did not happen, or null when none has failed. */
  failed: string | null;
  /** Whether every frame is being searched for a track; nothing waits on it. */
  following: boolean;
  /** While frames are searched for a track: how many of them are searched and kept, of how many. */
  progress: { done: number; total: number } | null;
  /**
   * Search again, at the floor and merge distance given, in angstroms.
   *
   * `opening` marks a scene searching itself as it loads rather than somebody
   * pressing for it. The session holds slots back for presses, so twenty frames
   * filling a notebook can never be the reason the button sits there saying
   * "Searching"; see `cavitas.queries.RESERVED_FOR_A_PRESS`.
   */
  run(settings?: { minRadius?: number; minSeparation?: number; opening?: boolean }): Promise<void>;
  /**
   * Search every frame of the sequence on screen at the settings its cavities
   * were found at, and follow each cavity through them.
   *
   * Only the track is taken from the answer, so the poses and everything else
   * filed under a label stay; an answer about a scene that has since been
   * searched again is dropped.
   */
  follow(): Promise<void>;
}


/** The notice owned by cavity detection, so hiding that layer can dismiss it. */
export const CAVITY_NOTICE = "cavity-detection";

/** What a visible cavity search found, without reporting implementation timing. */
export function cavitySearchNotice(cavities: number, visible: boolean): string | null {
  if (!visible) return null;
  if (cavities === 0) return "No cavities";
  return `${cavities} ${cavities === 1 ? "cavity" : "cavities"}`;
}

/** What a search is asked with, whichever door answers it. */
export interface SearchRequest {
  id: string;
  index?: number;
  opening?: boolean;
  accuracy?: string;
  minRadius?: number;
  minSeparation?: number;
}

/** A search answered by the page's host rather than a Python session behind the page: the Mac app's own. */
export type HostSearch = (request: SearchRequest, runtime: Runtime) => Promise<{ ok?: boolean; error?: string; document?: SceneDocument }>;

let hostSearch: HostSearch | null = null;

/**
 * One step of following a run's cavities, answered by the host: search a batch of frames and keep them
 * (`{follow: [start, end]}`), link those kept (`{cachedTrack: end}`), or link every frame (`{track: true}`).
 */
export type HostFollow = (step: { follow?: [number, number]; cachedTrack?: number; track?: true }, runtime: Runtime) =>
  Promise<{ ok?: boolean; error?: string; cavityTrack?: CavityTrackDocument | null }>;

let hostFollow: HostFollow | null = null;

/**
 * Let the host answer Find cavities (`WorkspaceHost.searchCavities`, wired by the Workspace engine).
 *
 * The Mac app has no session behind its panes, but it can run the cavity search in a Python of the Mac's own
 * (user, 2026-11-06: "I mean the search cavity button u need to ahve", choosing the Mac's Python). Only the
 * press and the opening search go through it; following a run's cavities through its frames stays a session's.
 */
export function provideCavitySearch(search: HostSearch | null): void {
  hostSearch = search;
}

/** Whether this page can search at all, which is what decides the button. */
export function canSearch(): boolean {
  return pythonChannel() !== null || hostSearch !== null;
}

/**
 * Let the host follow a run's cavities through its frames (`WorkspaceHost.followCavities`): the Mac app's resident
 * search reads the run's frames from its file (user, 2026-11-06: "in between md playing frames, it uses spline to
 * smoothly go through frames, with smart connection of different frame cavities").
 */
export function provideCavityFollow(follow: HostFollow | null): void {
  hostFollow = follow;
}

/** Whether every frame can be searched for a track: a session does, and a host that reads the run itself. */
function canFollow(): boolean {
  return pythonChannel() !== null || hostFollow !== null;
}

/** Whether the host follows this page's runs, which reads a streamed run's frames from its file. */
function hostFollows(): boolean {
  return pythonChannel() === null && hostFollow !== null;
}


/** Frames searched per question while a track is built: a few per worker, so the badge moves and the pool is full. */
const FRAMES_PER_ASK = 16;

export const useCavitySearch = paneStore((runtime) => {
  /** The settings the scene on screen was last searched at, which a track repeats. */
  let searchedAt: { minRadius?: number; minSeparation?: number } = {};
  const accuracy = () => useScene.of(runtime).getState().settings.cavityAccuracy;
  return createStore<CavitySearch>((set, get) => ({
  running: false,
  failed: null,
  following: false,
  progress: null,
  async run(settings: { minRadius?: number; minSeparation?: number; opening?: boolean } = {}) {
    if (get().running) return;
    set({ running: true, failed: null });
    // The member the search names, decided where every other route decides it.
    // A packed set names none: its members are frames of one scene, which
    // carries one cavity menu for all of them, so the session searches the
    // scene. See `memberNamed` in `state/selection.ts`.
    const cursor = memberNamed(useSelection.of(runtime).getState().cursor, runtime);
    const request: SearchRequest = {
        id: requestId(),
        ...(cursor === null ? {} : { index: cursor }),
        ...(settings.opening ? { opening: true } : {}),
        ...{ accuracy: accuracy() },
        // What the panel is set to, sent only where it is a number: a search
        // with none is the search the session would have run itself.
        ...(typeof settings.minRadius === "number" ? { minRadius: settings.minRadius } : {}),
        ...(typeof settings.minSeparation === "number"
          ? { minSeparation: settings.minSeparation }
          : {}),
    };
    const viaHost = pythonChannel() === null ? hostSearch : null;
    const answer = (viaHost
      ? await viaHost(request, runtime).catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }))
      : await askPython("search", request, SEARCH_TIMEOUT, runtime)) as { ok?: boolean; error?: string; document?: SceneDocument };

    if (!answer?.ok || !answer.document) {
      const failed = answer?.error || "the session did not answer";
      set({ running: false, failed });
      notifyFailure(failed, runtime);
      return;
    }
    // Kept against the member it belongs to, so stepping away and back does not
    // search the same structure twice.
    const members = selectionOf(runtime);
    if (members && cursor !== null) members.documents[cursor] = answer.document;
    const stillHere = cursor === null || useSelection.of(runtime).getState().cursor === cursor;
    if (stillHere) {
      searchedAt = { minRadius: settings.minRadius, minSeparation: settings.minSeparation };
      useScene.of(runtime).getState().setDocument(answer.document);
    }
    publishDocument(answer.document, cursor ?? undefined, runtime);
    set({ running: false, failed: null });
    const notice = cavitySearchNotice(
      answer.document.cavities.length,
      useScene.of(runtime).getState().settings.showCavities,
    );
    if (stillHere && notice) notify(notice, CAVITY_NOTICE, runtime);
  },
  async follow() {
    if (get().following) return;
    let asked = useScene.of(runtime).getState().base;
    const total = asked.frames?.count ?? 0;
    if (total < 2) return;
    set({ following: true, progress: { done: 0, total } });
    const settings = {
      opening: true,
      accuracy: useScene.of(runtime).getState().document.search?.accuracy ?? accuracy(),
      ...(typeof searchedAt.minRadius === "number" ? { minRadius: searchedAt.minRadius } : {}),
      ...(typeof searchedAt.minSeparation === "number" ? { minSeparation: searchedAt.minSeparation } : {}),
    };
    const viaHost = hostFollows() ? hostFollow : null;
    const prefetch = (start: number) => viaHost
      ? viaHost({ follow: [start, Math.min(total, start + FRAMES_PER_ASK)] }, runtime)
      : askPython("search", { id: requestId(), ...settings, ...{ prefetch: [start, Math.min(total, start + FRAMES_PER_ASK)] } },
        SEARCH_TIMEOUT, runtime);
    let active = true;
    let previewBusy = false;
    let latestCached = 0;
    const preview = (end: number): void => {
      latestCached = end;
      if (previewBusy) return;
      previewBusy = true;
      void (viaHost
        ? viaHost({ cachedTrack: end }, runtime)
        : askPython("search", { id: requestId(), ...settings, ...{ cachedTrack: end } }, SEARCH_TIMEOUT, runtime)).then((value) => {
        const answer = value as { cavityTrack?: CavityTrackDocument };
        if (!active || useScene.of(runtime).getState().base !== asked) return;
        if (answer?.cavityTrack) {
          useScene.of(runtime).getState().adoptTrack(answer.cavityTrack);
          asked = useScene.of(runtime).getState().base;
        }
      }).finally(() => {
        previewBusy = false;
        if (active && latestCached > end) preview(latestCached);
      });
    };
    let pending = prefetch(0);
    // Keep the original workers full: start the next search before linking the
    // cached prefix on a separate request. Neither operation owns the playhead.
    for (let start = 0; start < total; start += FRAMES_PER_ASK) {
      const end = Math.min(total, start + FRAMES_PER_ASK);
      const kept = (await pending) as { ok?: boolean; error?: string };
      if (useScene.of(runtime).getState().base !== asked) {
        active = false;
        set({ following: false, progress: null });
        return;
      }
      if (!kept?.ok) {
        active = false;
        set({ following: false, progress: null });
        notifyFailure(kept?.error || "the session did not search the frames", runtime);
        return;
      }
      set({ progress: { done: end, total } });
      if (end >= total) break;
      pending = prefetch(end);
      preview(end);
    }
    active = false;
    if (viaHost) {
      const linked = await viaHost({ track: true }, runtime);
      set({ following: false, progress: null });
      if (!linked?.ok || !linked.cavityTrack) {
        notifyFailure(linked?.error || "the cavities were not followed through the frames", runtime);
        return;
      }
      if (useScene.of(runtime).getState().base !== asked) return;
      useScene.of(runtime).getState().adoptTrack(linked.cavityTrack);
      return;
    }
    const answer = (await askPython("search", { id: requestId(), ...settings, ...{ track: true } }, SEARCH_TIMEOUT, runtime)) as {
      ok?: boolean; error?: string; document?: SceneDocument };
    set({ following: false, progress: null });
    const track = answer?.document?.frames?.cavityTrack;
    if (!answer?.ok || !answer.document || !track) {
      notifyFailure(answer?.error || "the session did not follow the cavities through the frames", runtime);
      return;
    }
    if (useScene.of(runtime).getState().base !== asked) return;
    useScene.of(runtime).getState().adoptTrack(track);
    publishDocument(answer.document, undefined, runtime);
  },
  }));
});


/**
 * Which scenes this page has already asked about, so it asks once each.
 *
 * A member of a set, by its position; a single scene, by nothing. It is a
 * module-level set rather than state because nothing renders from it: it exists
 * to stop a second request, and a re-render on every answer would be the loop
 * it is there to prevent. An answer of "no cavities" counts as an answer, and a
 * failure counts as one too — a structure the session could not search does not
 * become searchable by being looked at again.
 */
const askedOf = paneSlot(() => new Set<string>());

/**
 * Search a scene that arrived without cavities, when the panel is set to.
 *
 * The three things that make this safe to leave on are all here rather than in
 * the search itself: it asks once per scene, it never asks while an answer is
 * outstanding, and it asks nothing at all of a page with no session behind it.
 * The search it then runs is the one the button runs, queued and bounded in
 * Python exactly as a pressed one is — see `cavitas.queries.SearchQueue` — so
 * the worst a page can do to a kernel here is one search per member it opens.
 */
export function useAutoCavities(): void {
  const runtime = useRuntime();
  const asked = askedOf(runtime);
  const wanted = useScene((state) => state.settings.findCavitiesOnOpen);
  const showCavities = useScene((state) => state.settings.showCavities);
  const cavities = useScene((state) => state.document.cavities.length);
  const running = useCavitySearch((state) => state.running);
  const cursor = useSelection((state) => state.cursor);
  const base = useScene((state) => state.base);
  const following = useCavitySearch((state) => state.following);

  useEffect(() => {
    if (!showCavities) clearNotice(CAVITY_NOTICE, runtime);
  }, [showCavities]);

  useEffect(() => {
    if (!wanted || cavities > 0 || running || !canSearch()) return;
    const member = memberNamed(cursor, runtime);
    const scene = member === null ? "scene" : `member ${member}`;
    if (asked.has(scene)) return;
    asked.add(scene);
    void useCavitySearch.of(runtime).getState().run({ opening: true });
  }, [wanted, cavities, running, cursor]);

  useEffect(() => {
    const frames = base.frames;
    // Once any frame is searched every frame is, whether the search was the
    // opening one or a press. A streamed run is followed only by a host that
    // reads its frames from the file; a session fetches them as it plays, and
    // following them there is one search per frame of a hundred thousand.
    if (!frames?.movingFramework || (frames.stream && !hostFollows()) || frames.cavityTrack || !base.cavities.length) return;
    if (running || following || !canFollow() || memberNamed(cursor, runtime) !== null || followed.has(base)) return;
    followed.add(base);
    void useCavitySearch.of(runtime).getState().follow();
  }, [base, running, following, cursor]);
}

/** The scenes already followed or being followed, so each is asked about once. */
const followed = new WeakSet<SceneDocument>();
