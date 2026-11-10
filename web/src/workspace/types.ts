import type { Handle, SceneDocument, Source } from "../library/types";
import type { CavityTrackDocument } from "../types";
import type { Model } from "./model";

/** What the Workspace asks of whoever hosts it: the app, a static folder, a kernel. */
export interface WorkspaceHost {
  /**
   * Read a path into a scene; `id` names the opened file (the app's session), shared by duplicated tabs. A run whose
   * cell changes is a scene per frame: `scene` is its first, and `run` hands over the frame the playhead reaches.
   */
  open(path: string, signal?: AbortSignal): Promise<{ id: string; title: string; scene: SceneDocument; source?: Source; run?: ChangingRun; ms?: Record<string, number> }>;
  /** The workspace no longer shows anything opened as `id`. */
  close(id: string): void;
  /** Asked when the person wants to open files (the empty state's Open…, ⌘T). The host shows its own dialog, then calls handle.open. */
  requestOpen?(): void;
  /**
   * A small structure read the way `open` reads a file, for the Workspace to build once at launch and close again
   * (`WorkspaceOptions.warm`); never offered as a tab or remembered as a recent file.
   */
  warm?(): Promise<{ id: string; title: string; scene: SceneDocument; source?: Source }>;
  /** Paths to offer in the empty state. */
  recent?(): Promise<string[]>;
  /** Take a path off the recent list (the start page's bin); resolves to the list as it now stands. */
  forgetRecent?(path: string): Promise<string[]>;
  /** A question in the host's own alert; resolves to the index of the choice taken, the last one (cancel) if dismissed.
   *  Without it the browser's confirm() is asked, and its OK is the first choice. */
  ask?(question: Question): Promise<number>;
  /**
   * Find the cavities of the structure opened as `id`, at frame `frame`: the Mac app runs the cavity search in a
   * Python of the Mac's own. It answers with the scene's cavity fields (`cavities`, `cavityRegions`, `search`,
   * `grouping`), which the Workspace lays over the scene on screen. Without it, Find cavities is not offered.
   */
  searchCavities?(id: string, request: CavitySearchRequest): Promise<{ ok: boolean; error?: string; fields?: Partial<SceneDocument> }>;
  /**
   * One step of following the cavities `searchCavities` found through the run's frames, in the same search: a batch
   * of frames searched and kept (`step.follow`), the kept frames linked for a preview (`step.cachedTrack`), or every
   * frame linked (`step.track`), answered as the scene's `cavityTrack`. Without it, a run's cavities stand still.
   */
  followCavities?(id: string, request: CavitySearchRequest & { step: CavityFollowStep }): Promise<{ ok: boolean; error?: string; cavityTrack?: CavityTrackDocument | null }>;
}

/** Which step of following a run's cavities is asked for. */
export interface CavityFollowStep {
  follow?: [number, number];
  cachedTrack?: number;
  track?: true;
}

/** What Find cavities asks the host: the file and frame on screen, and the panel's numbers. */
export interface CavitySearchRequest {
  path: string;
  frame: number;
  minRadius?: number;
  minSeparation?: number;
  accuracy?: string;
}

/** A run whose cell changes: how many frames it has, and the scene of any one of them. */
export interface ChangingRun {
  count: number;
  /** Frame `frame`'s scene, drawn in its cell damped over `cellDamping` frames (1, or left out, is the frame as read). */
  scene(frame: number, options?: { cellDamping: number }): Promise<SceneDocument>;
}

export interface Question {
  message: string;
  detail?: string;
  /** The answers, the default first and cancel last. */
  choices: string[];
}

export interface WorkspaceOptions {
  theme?: string;
  workerFactory?: () => Worker;
  /** How a series of frames is spread across a split's groups; Leading by default. Each split keeps its own. */
  distribution?: "leading" | "normalize";
  /** What a split's groups share; every channel on by default. Each split keeps its own. */
  link?: Partial<LinkState>;
  /** The tab strip's left inset in CSS px (the app's traffic lights), its right inset (what the app stands at the strip's end, e.g. the agent's mark), and attributes put on the strip element, e.g. {"data-tauri-drag-region": ""}. */
  strip?: { insetLeft?: number; insetRight?: number; attributes?: Record<string, string> };
  /**
   * Build the viewer once in the background as the Workspace starts, from `host.warm()`'s structure, so the first
   * file opened finds its renderer, programs and code already made. Off by default.
   */
  warm?: boolean;
  /** "native": the strip and the empty state are transparent so the host's window material shows through. "css" (default): design.md's frosted glass. */
  glass?: "native" | "css";
}

export interface LinkState {
  rotation: boolean;
  pan: boolean;
  zoom: boolean;
  playhead: boolean;
}

export interface WorkspaceState {
  /** Every group, in strip order; a group holds one tab, and a split is two groups or more. */
  groups: { id: string; tabs: string[]; active: string | null }[];
  /** The tree of the strip's entry showing: `{group: "g1"}` leaves, and `{split: "row" | "column", sizes, children}` with shares summing to one. */
  layout: unknown;
  /** The strip's entries, in order: a lone tab (one tab, one leaf) or a split, drawn as one tab. */
  strip: { id: string; tabs: string[]; layout: unknown }[];
  /** The entry filling the window. */
  showing: string | null;
  tabs: { pane: string; id: string; title: string; frame: number; frames: number; status: "loading" | "building" | "ready" }[];
  distribution: "leading" | "normalize";
  link: LinkState;
  /** The showing tab of the focused group. */
  focused: string | null;
  /** A new tab's start page is showing (`newTab()`). */
  newTab: boolean;
}

export type WorkspacePane = Pick<Handle, "layers" | "snapshot" | "set" | "seek" | "automation">;

export interface WorkspaceHandle {
  ready: Promise<void>;
  /** Open a path as a new tab: a lone tab after the one showing (or after `group`'s), or with `split`, into the split showing, right of or below `group` (the focused one if none). Resolves to the new tab's pane id. */
  open(path: string, at?: { group?: string; split?: "right" | "down" }): Promise<string>;
  /** Files dropped at client coordinates: the edge zones split beside that group, the middle opens lone tabs after it. */
  drop(paths: string[], point: { x: number; y: number }): Promise<string[]>;
  close(pane: string): void;
  focus(pane: string): void;
  split(pane: string, direction: "right" | "down"): void;
  /** Break the split holding `pane` into lone tabs, where it stood, in its order: the tab menu's Break Split. */
  breakSplit(pane: string): void;
  /** Asks the host to move a tab to a new window: the tab menu's Move to New Window, as a `change` event `{request: "new-window", pane}`. */
  newWindow(pane: string): void;
  /** Shares the host id and the parsed scene; never reads the file again. */
  duplicate(pane: string): Promise<string>;
  /** Reopens the last closed tab, at its camera and frame; null when nothing was closed. */
  reopenClosed(): Promise<string | null>;
  /** A new tab, as a browser's: the start page (Open… and the recent files) until a file opens; `false` leaves it. */
  newTab(show?: boolean): void;
  /** The split showing's frames and links. */
  set(patch: { distribution?: "leading" | "normalize"; link?: Partial<LinkState> }): void;
  state(): WorkspaceState;
  /** One tab's view, the same Handle shape mount() returns (snapshot/set/seek/automation). */
  pane(pane: string): WorkspacePane;
  /**
   * Carry out one agent command on a tab's pane, the route Python's `View.agent`, the `cavitas` CLI and the app's
   * agent socket share: its `{result}`, or `{error, fix}`, in the same task.
   */
  command(pane: string, method: string, params: Record<string, unknown>): Record<string, unknown> | Promise<Record<string, unknown>>;
  /**
   * Put `scene` in a tab in place of what it shows, keeping its camera and display settings: a run whose cell
   * changes is a scene per frame (`spec/desktop/app.md`, "Changing-cell runs").
   */
  replaceScene(pane: string, scene: SceneDocument): void;
  /** The strip and its splits as the Workspace model holds them, tabs named by pane (`workspace/model.ts`). */
  model(): Model;
  /** Take a whole strip from outside, as the cloud link does (`spec/desktop/cloud-link.md`); every tab it names must be open. */
  adopt(next: Model): void;
  /** Where a tab's scene stands in the viewport while it shows, in CSS pixels; null while it is put away. */
  rect(pane: string): DOMRect | null;
  /** Move the strip's left inset, as `strip.insetLeft` set it: the app gives it up when its window's buttons go (fullscreen). */
  inset(left: number): void;
  /** Move the strip's right inset, as `strip.insetRight` set it: the app makes room for what it stands at the strip's end once that shows. */
  insetEnd(right: number): void;
  /**
   * `opened`: a tab of its own reached its first picture, `{pane, path, ms: {host, pieces?, pane, picture}}`, each in
   * milliseconds; `picture` counts from the ask and is null if no picture came within 30 s. `read`: the same stages
   * but `picture`, said as the tab is made.
   */
  on(type: "change" | "frame" | "selection" | "error" | "opened" | "read", fn: (event: unknown) => void): () => void;
  dispose(): void;
}
