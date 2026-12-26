import { createStore, type StoreApi } from "zustand/vanilla";
import { motionDamping, type FeatureApi, type HeldRun, type SceneInputs } from "../../feature/public";
import type { CavityTrackDocument, SceneDocument } from "./document";
import { cavityTrack, dressedFrame } from "./track";

/**
 * Asking the session for the cavities of the structure on screen.
 *
 * A scene arrives with its cavities or without them, and without them there is
 * nothing on this page that can produce any: the document carries coordinates,
 * and a cavity search is geometry over the structure those coordinates came
 * from. So the feature asks its Python (`api.compute`) and swaps in the scene
 * that comes back.
 *
 * The whole scene rather than a list of markers, because that is what the
 * answer is. A molecule the structure arrived with is named for the cavity it
 * sits in, and which cavity that is is what the search has just decided — so a
 * document built without cavities cannot have them laid over it afterwards.
 *
 * The app has no session behind its panes and runs the same search in a Python
 * of the machine's own (user, 2026-11-06: "I mean the search cavity button u
 * need to ahve"). It answers with the fields a search decides, laid over the
 * scene on screen.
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

export interface CavitySearch {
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

/** What a visible cavity search found, without reporting implementation timing. */
export function cavitySearchNotice(cavities: number, visible: boolean): string | null {
  if (!visible) return null;
  if (cavities === 0) return "No cavities";
  return `${cavities} ${cavities === 1 ? "cavity" : "cavities"}`;
}

/** What a search is asked with, beside the frame it is about. */
interface Asked {
  frame: number;
  /** The structure of a set the search names; null for a scene, whose frames carry one cavity menu for all of them. */
  member: number | null;
  /** Nobody pressed for it: a scene searching itself as it opens, or a run being followed. */
  opening: boolean;
  accuracy: string;
  min_radius: number | null;
  min_separation: number | null;
}

/** Frames searched per question while a track is built: a few per worker, so the badge moves and the pool is full. */
const FRAMES_PER_ASK = 16;

/** A run whose cell changes, by the name it was opened under, shared by every viewer on it: the search its frames' cavities come from, and the track once followed. */
interface FollowedRun { reference: SceneDocument; track: CavityTrackDocument | null }
/** Held by the viewers that follow or draw it, and gone with the last of them. */
const runs = new Map<string, WeakRef<FollowedRun>>();

/** Work nobody wants any more: a newer search took its place, or the viewer closed. */
const ended = (error: unknown): boolean => error instanceof DOMException && error.name === "AbortError";
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^cavitas: /, "");

export function cavitySearch(api: FeatureApi): StoreApi<CavitySearch> {
  const { scene, run: sequence } = api;
  /** The last search, which following its cavities through the frames repeats on the same picture of the run. */
  let searched: { asked: Asked; held: HeldRun } | null = null;
  let following = new AbortController();
  let drawn: FollowedRun | undefined;
  const dressAgain = scene.dress((frame, index, run, damping) => {
    drawn = runs.get(run)?.deref();
    return dressedFrame(frame, index, run, drawn, damping === undefined ? undefined : damping <= 1 ? 0 : damping);
  });

  const ask = async (command: string, asked: object, held: HeldRun, signal?: AbortSignal) => (await api.compute(command, asked, { held, signal })).values;

  /** Follow a run whose cell changes through its frames, a batch at a time, then dress the frame on screen with the track; every frame reached afterwards is dressed as it arrives. */
  const followRun = async (name: string, reference: SceneDocument, { asked, held }: { asked: Asked; held: HeldRun }): Promise<void> => {
    const { signal } = following, total = sequence.frames, run: FollowedRun = drawn = { reference, track: null };
    runs.set(name, new WeakRef(run));
    store.setState({ following: true, progress: { done: 0, total } });
    try {
      for (let start = 0; start < total; start += FRAMES_PER_ASK) {
        const end = Math.min(total, start + FRAMES_PER_ASK);
        await ask("follow", { ...asked, start, end }, held, signal);
        store.setState({ progress: { done: end, total } });
      }
      const { cavityTrack: track } = await ask("link", asked, held, signal);
      if (!track) throw new Error("the cavities were not followed through the frames");
      if (runs.get(name)?.deref() !== run) return;
      run.track = track as CavityTrackDocument;
      dressAgain(motionDamping(scene.get().settings));
    } catch (error) {
      if (!signal.aborted && !ended(error)) api.notice(reasonOf(error), { failed: true });
    } finally {
      if (!signal.aborted) store.setState({ following: false, progress: null });
    }
  };

  const store = createStore<CavitySearch>((set, get) => ({
    running: false,
    failed: null,
    following: false,
    progress: null,
    async run({ minRadius, minSeparation, opening = false } = {}) {
      if (get().running) return;
      set({ running: true, failed: null });
      const member = scene.member();
      const asked: Asked = {
        frame: member ?? scene.frame(), member, opening, accuracy: scene.get().settings.cavityAccuracy,
        // What the panel is set to, sent only where it is a number: a search with none is the search the session would have run itself.
        min_radius: minRadius ?? null, min_separation: minSeparation ?? null,
      };
      let document: SceneDocument;
      try {
        const held = await sequence.hold({ asRead: true });
        const values = await ask("search", asked, held) as { document?: SceneDocument; fields?: Partial<SceneDocument> };
        if (!values.document && !values.fields) throw new Error("the search gave nothing back");
        document = values.document ?? { ...scene.get().base, ...values.fields };
        searched = { asked, held };
      } catch (error) {
        if (ended(error)) return;
        const failed = reasonOf(error);
        set({ running: false, failed });
        api.notice(failed, { failed: true });
        return;
      }
      following.abort();
      following = new AbortController();
      if (get().following) set({ following: false, progress: null });
      const { selectionRun } = document;
      if (selectionRun !== undefined && sequence.frames > 1) void followRun(selectionRun, document, searched);
      const here = scene.show(document, member);
      set({ running: false, failed: null });
      const notice = cavitySearchNotice(document.cavities.length, scene.get().settings.showCavities);
      if (here && notice) api.notice(notice);
    },
    async follow() {
      if (get().following) return;
      let base = scene.get().base;
      const total = base.frames?.count ?? 0;
      if (total < 2) return;
      const { signal } = following;
      set({ following: true, progress: { done: 0, total } });
      const end = (failed?: string) => {
        if (signal.aborted) return;
        set({ following: false, progress: null });
        if (failed) api.notice(failed, { failed: true });
      };
      const adopt = (track: CavityTrackDocument) => {
        const withTrack = (document: SceneDocument): SceneDocument => (document.frames ? { ...document, frames: { ...document.frames, cavityTrack: track } } : document);
        scene.update(({ document, base }) => ({ document: withTrack(document), base: withTrack(base) }));
        base = scene.get().base;
      };
      const still = () => !signal.aborted && scene.get().base === base;
      const held = searched?.held ?? await sequence.hold({ asRead: true });
      const asked: Asked = {
        ...(searched?.asked ?? { frame: base.frames?.reference ?? 0, member: null, min_radius: null, min_separation: null }),
        opening: true, accuracy: scene.get().document.search?.accuracy ?? scene.get().settings.cavityAccuracy,
      };
      const prefetch = (start: number) => ask("follow", { ...asked, start, end: Math.min(total, start + FRAMES_PER_ASK) }, held, signal)
        .then(() => null, (error: unknown) => reasonOf(error));
      let active = true, linking = false, latest = 0;
      /** Draw what is searched so far, on a request beside the next batch's: neither owns the playhead. */
      const preview = (upTo: number): void => {
        latest = upTo;
        if (linking) return;
        linking = true;
        void ask("link", { ...asked, end: upTo }, held, signal).then(({ cavityTrack: track }) => {
          if (active && track && still()) adopt(track as CavityTrackDocument);
        }, () => {}).finally(() => {
          linking = false;
          if (active && latest > upTo) preview(latest);
        });
      };
      let pending = prefetch(0);
      for (let start = 0; start < total; start += FRAMES_PER_ASK) {
        const upTo = Math.min(total, start + FRAMES_PER_ASK), failed = await pending;
        if (failed || !still()) {
          active = false;
          return end(still() ? failed ?? undefined : undefined);
        }
        set({ progress: { done: upTo, total } });
        if (upTo >= total) break;
        pending = prefetch(upTo);
        preview(upTo);
      }
      active = false;
      try {
        const { cavityTrack: track, document } = await ask("link", asked, held, signal) as { cavityTrack?: CavityTrackDocument | null; document?: SceneDocument };
        end(track ? undefined : "the cavities were not followed through the frames");
        if (!track || !still()) return;
        adopt(track);
        if (document) scene.share(document);
      } catch (error) {
        if (!ended(error)) end(reasonOf(error));
      }
    },
  }));
  return store;
}

/**
 * Search a scene that arrived without cavities, when the panel is set to, and follow a run whose cavities were searched.
 *
 * The three things that make this safe to leave on are all here rather than in the search itself: it asks once per scene,
 * it never asks while an answer is outstanding, and it asks nothing at all where no Python would answer. An answer of "no
 * cavities" counts as an answer, and a failure as one too: a structure that could not be searched does not become
 * searchable by being looked at again.
 */
export function searchUnasked(api: FeatureApi, search: StoreApi<CavitySearch>): void {
  const { scene } = api;
  const asked = new Set<string>(), followed = new WeakSet<SceneDocument>();
  const look = () => {
    const { document, base, settings } = scene.get(), { running, following, run, follow } = search.getState(), member = scene.member();
    if (running || !api.canCompute()) return;
    const name = member === null ? "scene" : `member ${member}`;
    if (settings.findCavitiesOnOpen && !document.cavities.length && !asked.has(name)) {
      asked.add(name);
      void run({ opening: true });
      return;
    }
    // Once any frame is searched every frame is, whether the search was the opening one or a press. A streamed run is
    // followed only where the frames are read from the file at once; elsewhere they are fetched as they play, and
    // following them would be one search a frame of a hundred thousand.
    const { frames } = base;
    if (following || member !== null || !frames?.movingFramework || cavityTrack(base) || !base.cavities.length || followed.has(base)) return;
    if (frames.stream && api.canCompute() !== "host") return;
    followed.add(base);
    void follow();
  };
  let shown = scene.get().settings.showCavities;
  scene.subscribe(({ settings }) => {
    if (shown && !settings.showCavities) api.notice(null);
    shown = settings.showCavities;
    look();
  });
  search.subscribe(look);
  // The first look waits for the viewer to stand.
  void Promise.resolve().then(look);
}

/** Whether a scene that will be searched as it opens has yet to hear back. */
export const awaited = (api: FeatureApi, search: StoreApi<CavitySearch>) => ({ document, settings }: SceneInputs): boolean =>
  settings.findCavitiesOnOpen && api.canCompute() !== null && !document.search && !document.cavities.length && !search.getState().failed;
