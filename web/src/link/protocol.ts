import { htmlBoot } from "../state/html-boot";
import type { PanelPlace } from "../state/store";
import type { Motion } from "../shell/clock";
import type { Grid, LayoutNode } from "../shell/layout";
import type { CameraChannel } from "../shell/protocol";
import type { CavityOverride, FramePoses, Pose, SceneDocument, Settings, Vec3 } from "../types";
import type { AxisName } from "../document/structure-types";

/**
 * What two copies of this viewer say to each other, independent of how they say it.
 *
 * The messages below are the whole vocabulary of a linked view, and nothing in
 * them names a window, an origin or a socket. That is deliberate: the same five
 * messages travel between an opener and its popup, between a notebook frame and
 * a page served on loopback, and — when there is a desktop shell around this
 * application — between a webview and its host process. A transport is then a
 * small file that carries these and nothing else; see `channel.ts`.
 */

/** Marks a message as ours on transports that carry other traffic too. */
export const LINK_ENVELOPE = "cavitas:linked-view";

/** The separate conversation with the page holding this frame; see `host.ts`. */
export const HOST_ENVELOPE = "cavitas:link-host";

/** The serializable part of the scene store shared with a linked view. */
export interface LinkedSceneState {
  settings: Settings;
  cavityOverrides: Record<string, CavityOverride>;
  poses: Record<string, Pose>;
  framePoses: FramePoses;
  fileName: string;
  title: string;
  tab: PanelPlace;
  folds: Record<string, boolean>;
}

/**
 * The part of the strip's state two copies of a set share.
 *
 * Which member is open is the first of them, and it is the one that makes the
 * rest of the reading mean anything: a scene reading describes the member the
 * cursor names, so a window sitting on another member would be drawing one
 * structure's guests onto another's. It is also the only thing said about the
 * rows: a member's card is open because it is the member on screen, so the
 * cursor carries that too. The other two are the list as a surface — whether it
 * is showing and how wide — carried for the same reason the right panel's own
 * width and tab are.
 *
 * `loading` and `failed` are deliberately not here. They say what this copy is
 * doing about a member it was not handed, and each copy asks Python for itself.
 */
export interface LinkedSelectionState {
  cursor: number;
  open: boolean;
  width: number;
}

/**
 * The part of the camera that means the same thing in both windows: its turn.
 *
 * A `CameraFrame` also carries an offset and a zoom, and neither of them
 * travels. Both are measured from the framing the scene opened at — `Fit All`,
 * inside the band of canvas the list and the panel leave — so their origin is a
 * function of this window's size, of which surfaces are open in it, and of how
 * large the scene currently is. None of those three is shared. Two windows that
 * agreed on the numbers would therefore disagree on the picture, and every time
 * one of them re-fitted — when a search adds markers to the scene, when a set is
 * stepped to the next member — its origin moved under numbers the other was
 * still holding, and the structure slid across the far window on its own.
 *
 * The turn has no such origin. It is read straight off the view's quaternion and
 * is the same rotation on any canvas, so it is the one camera quantity a link
 * can carry honestly. It is also the one that is a decision: which way round to
 * look at a structure is a finding, where to pan and how close to sit is each
 * window making room for it.
 */
export interface LinkedCamera {
  angles: Vec3;
}

/**
 * One complete reading of the viewer, including its high-frequency camera.
 *
 * `selection` is absent on a page that carries a single scene, which is most
 * of them, and a peer that receives none leaves its own list alone.
 */
export interface LinkedViewerState {
  scene: LinkedSceneState;
  selection?: LinkedSelectionState;
  camera: LinkedCamera;
}

/**
 * One thing a linked view says.
 *
 * `state` is the whole reading and is sent when a peer arrives or asks; `scene`
 * and `camera` are the two halves of it, sent apart afterwards because they
 * change at completely different rates and coalesce differently. The list
 * travels inside `scene` rather than in a message of its own: it changes when
 * somebody clicks a row, which is the pace of the panel and not of a drag, and
 * a cursor that arrived a frame apart from the scene it names would be a window
 * showing one member's settings over another member's structure.
 *
 * `document` is the one message that carries a structure rather than a reading
 * of one, and only a cavity search produces it: the scene is replaced outright
 * by the one the search would have built, so a copy that was only sent the
 * reading would draw the settings of a scene with markers over a scene with
 * none. It carries the whole document rather than a list of cavities for the
 * reason the session answers with one -- a molecule the structure arrived with
 * is named for the cavity it sits in -- and it is sent rather than fetched
 * because a popup has no session of its own to ask. `index` names the member of
 * a set it belongs to, and is absent on a single scene.
 */
export type LinkMessage =
  | { kind: "ready" }
  | { kind: "closing" }
  | { kind: "state"; state: LinkedViewerState }
  | { kind: "scene"; scene: LinkedSceneState; selection?: LinkedSelectionState }
  | { kind: "document"; document: SceneDocument; index?: number }
  | { kind: "camera"; camera: LinkedCamera }
  | SplitMessage
  | GroupMessage;

/**
 * What two copies of a split page keep alike: the page's own reading rather
 * than any one scene's. Each pane's panel stays its own, as it does beside a
 * notebook cell. `view` is one pane's camera as it travels between panes, so
 * the pane with the same number in the other copy takes it.
 */
export type SplitMessage =
  | { kind: "page"; page: SplitReading }
  | { kind: "motion"; motion: Motion }
  | { kind: "view"; pane: number; view: number[] }
  /** What one pane's own panel says to the same pane in the other copy, carried by the page. */
  | { kind: "pane"; pane: number; message: LinkMessage };

/**
 * What the pages of one link group say besides a split's `motion` and `view` (`spec/split/link-groups.md`): a page
 * that opens asks where the group stands (`join`, with how many frames it has, none for a control page) and every page
 * already in it answers (`reading`, addressed to the page that asked); a control page bonds or frees the channels for
 * every page and turns every page's camera home or down a lattice vector of its own cell.
 */
export type GroupMessage =
  | { kind: "join"; count: number | null }
  | { kind: "reading"; to: string; reading: GroupReading }
  | { kind: "channels"; channels: GroupChannel[] }
  | { kind: "look"; at: "home" | AxisName };

/** What a link group can share: the camera's channels and the playhead, named as `Split(link=...)` names them. */
export type GroupChannel = CameraChannel | "playhead";
export const GROUP_CHANNELS: readonly GroupChannel[] = ["rotation", "pan", "zoom", "playhead"];

/** A view's link group, as Python writes it into the scene document (`linkGroup`). */
export interface LinkGroup {
  name: string;
  scope?: string;
  channels: GroupChannel[];
}

/** Where a group stands: its playhead, the last view a hand made in it, what it shares, and each page's frames. */
export interface GroupReading {
  motion: Motion;
  fps: number;
  view: number[] | null;
  channels: GroupChannel[];
  counts: Record<string, number>;
}

export interface SplitReading {
  shown: boolean[];
  grid: Grid | null;
  layout: LayoutNode;
  channels: CameraChannel[];
}

/** What a split window opens knowing, in its bootstrap's `state`. */
export interface SplitOpening {
  /** `panes` is each pane's panel as the page it copies has it, null for one not yet loaded there. */
  split: { page: SplitReading; motion: Motion; panes?: (LinkedPanel | null)[] };
}

/** A viewer's panel as it travels: the scene's settings and edits, and its list. */
export interface LinkedPanel {
  scene: LinkedSceneState;
  selection?: LinkedSelectionState;
}

/** Which half of a link a page is. Only ever compared, never interpreted. */
export type LinkPeer = "source" | "linked";

/**
 * Written ahead of the application in a page that is itself a linked view.
 *
 * `base` is present when the page was fetched from a session server and absent
 * when it was written directly into a popup by its opener. It is what decides
 * which transport the page connects back on, so it is the one field that says
 * anything about how this view is being hosted.
 */
export interface LinkBootstrap {
  session: string;
  state?: LinkedViewerState | SplitOpening;
  base?: string;
}

declare global {
  interface Window {
    __CAVITAS_LINKED__?: LinkBootstrap;
  }
}

/** The opening state carried by this document, if it is a linked view. */
export function linkBootstrap(): LinkBootstrap | null {
  const value = htmlBoot<LinkBootstrap>("__CAVITAS_LINKED__");
  return value && typeof value.session === "string" ? value : null;
}

/** The reading a linked viewer opens on, when this page is one. */
export function viewerOpening(): LinkedViewerState | undefined {
  const state = linkBootstrap()?.state;
  return state && "scene" in state ? state : undefined;
}

/** The reading a split window opens on, when this page is one. */
export function splitOpening(): SplitOpening["split"] | undefined {
  const state = linkBootstrap()?.state;
  return state && "split" in state ? state.split : undefined;
}

/** The panel one pane of a split window opens on: the same pane's in the page it copies. */
export function paneOpening(index: number): LinkedPanel | undefined {
  return splitOpening()?.panes?.[index] ?? undefined;
}

/**
 * Whether this application is itself a linked view rather than the source.
 *
 * Here rather than beside the sync it decides things about, because the memory
 * needs it too and must not reach through `link/sync.ts` to ask: that module
 * reads the scene store, which reads this one.
 */
export function isLinkedView(): boolean {
  return linkBootstrap() !== null;
}

/** A session name, for a link this page is the one starting. */
export function newSession(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
