

import type { AxisName, AxisRepeat, CavityOverride, CavityTrackDocument, FramePoses, PartStyleDocument, Pose, SceneDocument, Settings, Vec3 } from "../types";
import type { CameraFrame } from "../viewer/frame";

import { type Remembered } from "./memory";

import { type LinkedSceneState } from "../link/protocol";

/**
 * What a scene opens on: its document, the key its remembered state is filed
 * under (`scene-key.ts`), that remembered state, and the camera it opens at.
 *
 * The document is the page's own, unless it carries a set and opens on a member
 * other than the one written into it — which is what a linked window does when
 * the notebook it mirrors has stepped the list. See `state/selection.ts`.
 */
export interface Opening {
  document: SceneDocument;
  sceneKey: string;
  remembered: Remembered;
  camera: Partial<CameraFrame> | undefined;
  /** The panel the copy this is linked to had when this one was opened. */
  linked: LinkedSceneState | undefined;
}

/** The panel's subjects, in the order their tabs sit in. */
export type TabKey = "cavities" | "structure" | "selection" | "summary" | "properties" | "scene" | "interaction" | "export" | "cache" | "cloud"
  | "settings" | "preferences" | "widgets";

/** Where the panel stands: on its home screen, or inside one of its subjects. */
export type PanelPlace = "home" | TabKey;

export interface SceneState {
  document: SceneDocument;
  /**
   * The scene as Python built it, before any rung was applied to it.
   *
   * Every grouping is computed from this rather than from the one on screen, so
   * the rungs do not compound: stepping up the ladder and back down lands on
   * exactly what arrived, labels and colours alike.
   */
  base: SceneDocument;
  /** The sparse styles Python supplied, so Reset can restore them exactly. */
  partDefaults: Record<string, PartStyleDocument>;
  /**
   * Which rung of the scene's tolerance ladder the list is grouped at.
   *
   * A scene opens on the rung its own search wrote, so a page says what Python
   * said. Moving it relabels the cavities and everything filed under a label;
   * see `state/grouping.ts`. It is not remembered across scenes, because the
   * tolerance a material wants is a fact about that material.
   */
  rung: number;
  settings: Settings;
  cavityOverrides: Record<string, CavityOverride>;
  /**
   * The poses on screen: the still scene's, or the frame on screen's.
   *
   * In a sequence this is a reading of `framePoses` at the playhead, kept here
   * so everything that asks where a guest is — the clearance, the fields, the
   * export, the link — asks one record. `state/frame-poses.ts` keeps the two in
   * step both ways: a field typed here is filed under its frame, and a playhead
   * that moves brings that frame's own record back.
   */
  poses: Record<string, Pose>;
  /**
   * A sequence's poses frame by frame, holding only what a hand has moved.
   *
   * A pose belongs to the frame it was typed on. The frames of one list need
   * not be one motion, and even along one band the framework can close or split
   * the cavity a guest was named for, so "+1 Å in x" is a different move in
   * every image. Copying a pose to other frames is an action of its own.
   */
  framePoses: FramePoses;
  /**
   * The cavity whose page the panel is showing, or none for the tab.
   *
   * Transient: it is where somebody is looking, not what was done to the
   * structure, so it is neither remembered nor sent to a linked window.
   */
  focus: string | null;
  /**
   * Whether the panel is showing the Lattice box page, where the box is slid
   * and dragged. Transient like `focus`: neither remembered nor sent on.
   */
  boxPage: boolean;
  /**
   * A box offset under the hand that the atoms have not been re-placed in yet
   * (`viewer/box-slide.ts`): drawn as the box only, applied to `window` when the
   * hand rests. Transient.
   */
  boxDraft: Vec3 | null;
  /** Whether the lattice box is being moved by hand: a drag held, or a slider moved in the last moment. Transient. */
  boxMoving: boolean;
  /** Whether a move on the Lattice box page turned periodic context off, to be turned back on when the page is left. Transient. */
  contextOffForBox: boolean;
  /** Whether the panel is showing the Cut plane page, where the plane is set and turned. Transient like `boxPage`. */
  cutPage: boolean;
  /**
   * While the scene's widgets are being edited, whether the panel and the list were open before, so leaving puts them
   * back; null when not editing. Transient (`spec/panel/widgets.md`).
   */
  widgetEdit: { panel: boolean; strip: boolean; widgets: Settings["widgets"] } | null;
  /** A plane under the hand the atoms have not been cut by yet (`viewer/cut-turn.ts`): drawn as the sheet only. Transient. */
  cutDraft: NonNullable<Settings["cut"]> | null;
  /** How long the last scene rebuild took, in ms: whether the atoms can follow a drag live. */
  rebuildMs: number;
  fileName: string;
  /** The scene's caption, editable in place rather than fixed at build time. */
  title: string;
  tab: PanelPlace;
  /**
   * Which named groups are open, across every section of the panel.
   *
   * Kept here rather than inside each group because a tab is thrown away and
   * rebuilt when it is switched to, and a set of controls that folded itself
   * shut every time the tab was left would be a set of controls nobody opens
   * twice. Absent means closed; a group that should start open says so.
   */
  folds: Record<string, boolean>;
  patch(values: Partial<Settings>): void;
  /** Move the lattice box by hand on its page: a corner change turns periodic context off until the page is left. */
  moveBox(window: Settings["window"]): void;
  /** Set or inherit one field on a structure-local named part. */
  setPartStyle(name: string, key: keyof PartStyleDocument, value: string | number | undefined): void;
  /** Set the shared marker fill, replacing any group or cavity fill overrides. */
  setCavityOpacity(opacity: number): void;
  toggleFold(id: string): void;
  openFold(id: string): void;
  setTitle(title: string): void;
  /** Open a different structure in the same window. See `state/selection.ts`. */
  setDocument(document: SceneDocument): void;
  /** Take a sequence's cavities followed through its frames; see `state/cavity-track.ts`. */
  adoptTrack(track: CavityTrackDocument | null): void;
  /** Group the cavities at a different tolerance. See `state/grouping.ts`. */
  setRung(place: number): void;
  setTab(tab: PanelPlace): void;
  /** Change one axis's repeat; `shift` whole cells move the lattice box along that axis in the same write (an edge drag that takes away the cell under study). */
  setRepeat(axis: AxisName, values: Partial<AxisRepeat>, shift?: number): void;
  setOverride(label: string, values: CavityOverride): void;
  setOverrides(labels: readonly string[], values: CavityOverride): void;
  clearOverride(label: string): void;
  setPose(label: string, values: Partial<Pose>): void;
  resetPose(label: string): void;
  resetAllPoses(): void;
  /** Give each of `frames` this pose, each read against its own frame. */
  copyPose(label: string, pose: Pose, frames: readonly number[]): void;
  /** Put one guest back where every frame had it. */
  resetPoseEverywhere(label: string): void;
  /** Turn the panel into one cavity's page. */
  openCavity(label: string): void;
  openBox(): void;
  leaveBox(): void;
  /** Start editing the scene's widgets: the panel shuts, remembering whether it and the list (`strip`) were open. */
  editWidgets(strip: boolean): void;
  /**
   * Stop editing the widgets: kept, or put back as they were when editing began. The panel opens again if it was
   * open; the list's state is returned for its own store.
   */
  doneWidgets(keep: boolean): { strip: boolean };
  /** Open the Cut plane page, putting in (0 0 1) at 0 Å when there is no cut. */
  openCut(): void;
  leaveCut(): void;
  /** Go back from a cavity's page to the tab it was opened from. */
  leaveCavity(): void;
  setFileName(name: string): void;
  resetSettings(): void;
}