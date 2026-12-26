/** The scene on screen as a feature reads and changes it: what is saved of it, the viewer's settings, and what was set by hand (`spec/engine/extensions.md`). */
import { publishDocument } from "../link/sync";
import { frameIndex } from "../state/frame-list";
import { paneSlot, type Runtime } from "../state/runtime";
import { memberNamed, selectionOf, useSelection } from "../state/selection";
import { useScene } from "../state/store";
import type { FramePoses, MarkOverride, Pose, SceneDocument, Settings } from "../types";

/** What a feature sees of a viewer's state: the names a saved scene and the settings have. */
export interface SceneState {
  /** The scene as it is drawn. */
  document: SceneDocument;
  /** The scene as it arrived, before its cavities were grouped at another tolerance. */
  base: SceneDocument;
  settings: Settings;
  patch(values: Partial<Settings>): void;
  /** What was set by hand on one cavity, by its name. */
  cavityOverrides: Record<string, MarkOverride>;
  /** Where each molecule was turned and moved to, by the name it is filed under, and on which frames of a run. */
  poses: Record<string, Pose>;
  framePoses: FramePoses;
  /** Which of the scene's groupings its cavities are named by. */
  rung: number;
  setRung(place: number): void;
  /** The thing whose own page the panel shows, or null. */
  focus: string | null;
  openItem(name: string): void;
  closeItem(): void;
  /** Which folds of the panel a hand has opened or shut. */
  folds: Record<string, boolean>;
  openFold(id: string): void;
}

/** Turns one frame of a run whose cell changes into the scene to show; `run` names the run, `damping` how far Motion damping reaches. */
export type Dress = (frame: SceneDocument, index: number, run: string, damping?: number) => SceneDocument;

export interface SceneAccess {
  get(): SceneState;
  /** Change the state, as a hand on the panel does. */
  update(change: (state: SceneState) => Partial<Pick<SceneState, "document" | "base" | "settings" | "cavityOverrides" | "poses" | "framePoses" | "focus">>): void;
  /** Hear every change; the feature stops hearing them when it goes. */
  subscribe(listener: (now: SceneState, before: SceneState) => void): void;
  /** The whole frame on screen. */
  frame(): number;
  /** Which structure of a set is on screen, where each is a scene of its own; null for a structure or a run. */
  member(): number | null;
  /** Put a scene worked out from the one on screen in its place, and in every window linked to this one. False when the viewer has since moved to another structure of the set, which keeps it. */
  show(document: SceneDocument, member?: number | null): boolean;
  /** Hand a scene to the linked windows alone. */
  share(document: SceneDocument): void;
  /** Dress every frame of a run whose cell changes as it arrives; the answer dresses the ones in hand again. */
  dress(dress: Dress): (damping?: number) => void;
}

const dressers = paneSlot(() => new Set<Dress>());

/** A frame as the features of `runtime` dress it, marked as frame `index` of `run`; only marked before the viewer is made. */
export function dressed(runtime: Runtime | null | undefined, frame: SceneDocument, index: number, run: string, damping?: number): SceneDocument {
  let scene: SceneDocument = { ...frame, selectionIndex: index, selectionRun: run };
  if (runtime) for (const dress of dressers(runtime)) scene = dress(scene, index, run, damping);
  return scene;
}

export function sceneAccess(runtime: Runtime, stops: (() => void)[]): SceneAccess {
  const store = useScene.of(runtime);
  return {
    get: () => store.getState(),
    update: (change) => store.setState((state) => change(state)),
    subscribe(listener) { stops.push(store.subscribe(listener)); },
    frame: () => frameIndex(runtime),
    member: () => memberNamed(useSelection.of(runtime).getState().cursor, runtime),
    show(document, member = null) {
      const set = selectionOf(runtime);
      if (set && member !== null) set.documents[member] = document;
      const here = member === null || useSelection.of(runtime).getState().cursor === member;
      if (here) store.getState().setDocument(document);
      publishDocument(document, member ?? undefined, runtime);
      return here;
    },
    share: (document) => publishDocument(document, undefined, runtime),
    dress(dress) {
      const own = dressers(runtime);
      own.add(dress);
      stops.push(() => own.delete(dress));
      return (damping) => {
        const { base, setDocument } = store.getState(), run = base.selectionRun;
        if (run === undefined) return;
        const set = selectionOf(runtime);
        set?.documents.forEach((held, index) => { if (held) set.documents[index] = dress(held, index, run, damping); });
        setDocument(dress(base, useSelection.of(runtime).getState().cursor, run, damping));
      };
    },
  };
}
