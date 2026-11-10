import { motionDamping } from "../lib/cell-damping";
/**
 * The Workspace's engine: the split page's shell, driven by the Workspace's model (`spec/desktop/workspace.md`).
 *
 * Every open tab is a pane of the shell. A group is a leaf of the shell's layout showing its active tab's pane;
 * a tab behind it is a pane put away, which the shell keeps loaded and tells where the playhead settles. The
 * shell's pane list, layout and shown set grow and shrink here as tabs open and close; the rail is rebuilt from
 * the panes on screen, and Normalize places each pane's frames on it (`distributedAt` in `shell/protocol.ts`).
 *
 * The shell's stores are the document's (`shell/store.ts`, `sync/split.ts`), so a document holds one Workspace,
 * and none beside a split page.
 */
import { createRoot, type Root } from "react-dom/client";
import { createStore, type StoreApi } from "zustand/vanilla";
import { setHtmlBoot } from "../state/html-boot";
import { createRuntime, disposeRuntime, holdRoot, RuntimeContext, windowRuntime, type Runtime } from "../state/runtime";
import { hasPieces, loadPieces } from "../document/pieces";
import { Shell } from "../shell/Shell";
import { startConversation } from "../shell/conversation";
import { madePaneScenes, pageCanvas, paneScene } from "../shell/PaneRoot";
import { useShell } from "../shell/store";
import { CAMERA_CHANNELS, paneFrames, spreadAt, type PaneEntry, type PanesPage } from "../shell/protocol";
import { isPane, type LayoutNode } from "../shell/layout";
import { paneAlone, paneStands, playheadAt, relink, resync, setMotion, setRail } from "../sync/split";
import { playheadOf } from "../sync/playhead";
import { replaceRail, sceneFrames, usePlayback } from "../state/playback";
import { sharedPlayhead } from "../state/defaults";
import { useScene } from "../state/store";
import { provideCavitySearch, provideCavityFollow, useCavitySearch } from "../state/cavities";
import { dressedFrame } from "../state/cavity-track";
import { selectionOf, useSelection } from "../state/selection";
import { notifyFailure } from "../ui/Notice";
import type { CavityTrackDocument, SceneDocument } from "../types";
import { useCamera } from "../state/camera";
import { usePicked } from "../state/picked";
import { frameCount, frameIndex } from "../state/frame-list";
import { SettingsSchema } from "../state/schema";
import { themed, THEMES, type ThemeName } from "../state/themes";
import { currentViewerHandle } from "../viewer/handle";
import { automationFor } from "../lib/automation";
import { carryOut } from "../lib/agent";
import type { Source, ViewState } from "../library/types";
import css from "../library/viewer.css?inline";
import workspaceCss from "./workspace.css?inline";
import { registerProperties } from "../library/styles";
import { yieldPage } from "../lib/yield-page";
import {
  addTab, allTabs, breakSplit, EMPTY, entryGroups, focusedTab, focusTab, groupId, groupNumber, groupOf, layoutOf, maximize, moveEntry, moveTab,
  orderedGroups, publicLayout, removeTab, selectTab, setLayout, stepTab, stripGroups, type Model, type Place, type Side,
} from "./model";
import { zoneAt } from "./zones";
import { WorkspaceChrome } from "./Chrome";
import { layersFor } from "../state/layers";
import type { CavitySearchRequest, ChangingRun, LinkState, Question, WorkspaceHost, WorkspaceOptions, WorkspacePane, WorkspaceState } from "./types";

/** What the chrome draws a tab from. */
export interface TabView {
  pane: string;
  id: string;
  path: string;
  title: string;
  frames: number;
  status: "loading" | "building" | "ready";
}

/** What the chrome reads; the model is the Workspace's, the rest is said about it. */
export interface View {
  model: Model;
  tabs: Record<string, TabView>;
  /** The background of the scene showing in the focused group, whose light or dark the chrome wears. */
  background: string;
  recent: string[];
  /** A new tab is showing: the start page (Open… and the recent files) stands over the groups until a file opens. */
  fresh: boolean;
  /** The tab whose first picture is awaited: the loading sheet stays over it, and fades away once it is drawn. */
  settling: string | null;
}

/** What the chrome may ask of the Workspace. */
export interface Controller {
  store: StoreApi<View>;
  options: WorkspaceOptions;
  canRequestOpen: boolean;
  requestOpen(): void;
  /** Show or leave the new tab's start page. */
  newTab(show?: boolean): void;
  canForgetRecent: boolean;
  forgetRecent(path: string): void;
  /** A question in the host's alert, or the browser's confirm(): the index of the choice taken. */
  ask(question: Question): Promise<number>;
  open(path: string): void;
  focus(pane: string): void;
  close(pane: string): void;
  closeOthers(pane: string): void;
  split(pane: string, side: Side): void;
  duplicate(pane: string): void;
  newWindow(pane: string): void;
  move(pane: string, place: Place): void;
  /** Move a split, taken hold of as one tab, along the strip. */
  moveEntry(entry: string, index: number): void;
  /** Break the split holding `pane` into lone tabs. */
  breakSplit(pane: string): void;
  /** Each group's box on the page, from its showing pane's element. */
  groupRects(): { group: string; title: string; rect: DOMRect }[];
}

interface Tab extends TabView {
  index: number;
  scene: PanesPage["panes"][number]["scene"];
  source?: Source;
  run?: ChangingRun;
  job?: AbortController;
}

/**
 * A run whose cell changes, as a pane carries it: a set of whole scenes, one a frame, the first in hand and every
 * other asked of the host when the playhead reaches it. So the left list, the rail and the links step it as they
 * step any run, and nothing of it is drawn at a foot of its own.
 */
function changingPane(scene: SceneDocument, run: ChangingRun,
  dress: (frame: SceneDocument, index: number, damping?: number) => SceneDocument): Pick<PaneEntry, "selection" | "member"> {
  const count = Math.max(1, Math.trunc(run.count));
  return {
    selection: {
      query: "", of: null, value: null, sort: null,
      items: Array.from({ length: count }, (_, index) => ({ name: "", title: `Frame ${index + 1}`, formula: "", values: {} })),
      documents: Array.from({ length: count }, (_, index) => (index === 0 ? dress(scene, 0) : null)) as SceneDocument[],
    },
    member: (frame, options) => run.scene(frame, options).then((document) => dress(document, frame, options?.cellDamping)),
  };
}

interface Closed {
  path: string;
  group: string;
  camera?: ViewState["camera"];
  frame: number;
}

/** A document's one Workspace; a second, or one after a split page, is refused by name. */
let taken = false;

const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

function sameAt(a: readonly number[] | undefined, b: readonly number[] | undefined): boolean {
  if (a === b) return true;
  return !!a && !!b && a.length === b.length && a.every((value, index) => value === b[index]);
}

/** A tree with each leaf renamed. */
function mapLeaves(node: LayoutNode, leaf: (pane: number) => number): LayoutNode {
  if (isPane(node)) return { pane: leaf(node.pane) };
  return { ...node, children: node.children.map((child) => mapLeaves(child, leaf)) };
}

/** Resolve when `check` holds on some animation frame, or reject after `limit` ms. */
function until(check: () => boolean, signal?: AbortSignal, limit = 20_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const look = () => {
      if (signal?.aborted) return reject(signal.reason);
      if (check()) return resolve();
      if (performance.now() - started > limit) return reject(new Error("cavitas: a Workspace tab did not come up"));
      setTimeout(look, 0);
    };
    look();
  });
}

export interface WorkspaceEngine {
  ready: Promise<void>;
  open(path: string, at?: { group?: string; split?: "right" | "down" }): Promise<string>;
  drop(paths: string[], point: { x: number; y: number }): Promise<string[]>;
  close(pane: string): void;
  focus(pane: string): void;
  split(pane: string, direction: "right" | "down"): void;
  breakSplit(pane: string): void;
  newWindow(pane: string): void;
  duplicate(pane: string): Promise<string>;
  reopenClosed(): Promise<string | null>;
  newTab(show?: boolean): void;
  set(patch: { distribution?: "leading" | "normalize"; link?: Partial<LinkState> }): void;
  state(): WorkspaceState;
  pane(pane: string): WorkspacePane;
  command(pane: string, method: string, params: Record<string, unknown>): Record<string, unknown> | Promise<Record<string, unknown>>;
  rect(pane: string): DOMRect | null;
  inset(left: number): void;
  insetEnd(right: number): void;
  replaceScene(pane: string, scene: SceneDocument): void;
  /** The strip and its splits as the Workspace model holds them, tabs named by pane. */
  model(): Model;
  /** Take a whole strip from outside (the cloud link): every tab it names must be open here. */
  adopt(next: Model): void;
  dispose(): void;
}

export function startWorkspace(
  el: HTMLElement, host: WorkspaceHost, options: WorkspaceOptions, signal: AbortSignal,
  emit: (type: string, event: unknown) => void,
): WorkspaceEngine {
  if (taken) throw new Error("cavitas: a document holds one Workspace; dispose of nothing and mount it once per window");
  if (options.theme && !(options.theme in THEMES)) throw new Error(`cavitas: unknown theme ${options.theme}`);
  const page: PanesPage = { version: 1, layout: { pane: 0 }, panes: [], workspace: true,
    link: { camera: CAMERA_CHANNELS.filter((channel) => options.link?.[channel] !== false) } };
  const sources: (Source | undefined)[] = [];
  setHtmlBoot({ __CAVITAS_PANES__: page, __CAVITAS_SOURCES__: sources, __CAVITAS_LIBRARY__: true,
    __CAVITAS_WORKER_FACTORY__: options.workerFactory, __CAVITAS_ERROR__: (error: unknown) => emit("error", error) });
  const runtime = windowRuntime();
  if (runtime.boot.__CAVITAS_PANES__ !== page) {
    throw new Error("cavitas: this document already holds a viewer's page; mount the Workspace in a window of its own");
  }
  taken = true;

  let model: Model = EMPTY;
  // Each split keeps its own Leading or Normalize and its own links; these are the split showing's, and a split
  // opens with the Workspace's options.
  let distribution: "leading" | "normalize" = options.distribution ?? "leading";
  const link: LinkState = { rotation: true, pan: true, zoom: true, playhead: true, ...options.link };
  const kept = new Map<string, { distribution: "leading" | "normalize"; link: LinkState }>();
  let keptFor: string | null = null;
  const tabs = new Map<string, Tab>();
  const closed: Closed[] = [];
  const background = () => (options.theme ? THEMES[options.theme as ThemeName].background : "#ffffff");
  const store = createStore<View>(() => ({ model, tabs: {}, background: background(), recent: [], fresh: false, settling: null }));
  // Tabs are named in the order they open, apart from the shell's places: a warm-up pane, made at launch and closed
  // once drawn, takes a place of the shell's but no name, so the first tab a person opens is still p0.
  const warm = options.warm === true && typeof host.warm === "function";
  const named = new Map<number, string>();
  let naming = 0;
  // The page: the strip on top, the shell's stage under it, and the chrome's overlays over both.
  const shadow = el.shadowRoot ?? el.attachShadow({ mode: "open" });
  el.dataset.split = "";
  registerProperties(document, css);
  const style = document.createElement("style");
  style.textContent = css.replaceAll(":root", ":host").replaceAll("html:not", ":host:not") +
    ":host{display:block;position:relative;font-family:var(--font-sans);font-size:13px;line-height:1.5;letter-spacing:-.01em;-webkit-font-smoothing:antialiased}\n" +
    workspaceCss;
  const frame = document.createElement("div");
  frame.className = "ws";
  frame.dataset.glass = options.glass ?? "css";
  frame.style.setProperty("--ws-inset", `${Math.max(0, options.strip?.insetLeft ?? 0)}px`);
  frame.style.setProperty("--ws-inset-end", `${Math.max(0, options.strip?.insetRight ?? 0)}px`);
  const stage = document.createElement("div");
  stage.className = "ws-stage";
  stage.dataset.cavitasRoot = "";
  stage.tabIndex = -1;
  const chrome = document.createElement("div");
  chrome.className = "ws-chrome";
  frame.append(stage, chrome);
  shadow.append(style, frame);
  holdRoot(runtime, stage);
  startConversation();

  const shellRoot: Root = createRoot(stage);
  shellRoot.render(<RuntimeContext.Provider value={runtime}><Shell /></RuntimeContext.Provider>);

  // ---- the model, said to the shell ------------------------------------------------------------------------

  /** The shell's own layout and maximized pane, as last set here; anything else came from a hand on the page. */
  let pushed: { layout: LayoutNode | null; maximized: number | null } = { layout: null, maximized: null };
  let applying = false;
  let railKey = "";
  /** The panes the rail moves, as last said: the split showing's, or the focused one's with the playhead link off. */
  let railRiding: string | null = null;

  const tabOf = (pane: string | null | undefined) => (pane ? tabs.get(pane) : undefined);
  const activeIndex = (group: string | null) => tabOf(model.groups.find((record) => record.id === group)?.active)?.index ?? -1;
  const paneToTab = (index: number) => { const pane = named.get(index); return pane ? tabs.get(pane) : undefined; };

  function card() {
    return {
      groups: orderedGroups(model).length,
      distribution,
      link: { ...link },
      set: (patch: { distribution?: "leading" | "normalize"; link?: Partial<LinkState> }) => engine.set(patch),
    };
  }

  function view(): View {
    const focused = activeIndex(model.focused);
    const reading = focused >= 0 ? useShell.getState().panes[focused] : undefined;
    const record: Record<string, TabView> = {};
    for (const [pane, tab] of tabs) record[pane] = { pane, id: tab.id, path: tab.path, title: tab.title, frames: tab.frames, status: tab.status };
    const now = store.getState();
    // While a file reads, the window wears the ground its scene will open on.
    const ground = reading?.ready ? reading.background : background();
    return { model, tabs: record, background: ground, recent: now.recent, fresh: now.fresh,
      settling: now.fresh ? null : orderedGroups(model).map((group) => tabOf(group.active)).find((tab) => tab && tab.status !== "ready")?.pane ?? null };
  }

  /** Say the model to the shell: its layout, what is shown, the rail, the links. */
  /** Keep the split leaving's frames and links, and take up the split showing's. */
  function takeUp(): void {
    if (keptFor === model.showing) return;
    if (keptFor) kept.set(keptFor, { distribution, link: { ...link } });
    keptFor = model.showing;
    const own = keptFor ? kept.get(keptFor) : undefined;
    const next = own ?? { distribution: options.distribution ?? "leading", link: { rotation: true, pan: true, zoom: true, playhead: true, ...options.link } };
    distribution = next.distribution;
    if (CAMERA_CHANNELS.some((channel) => link[channel] !== next.link[channel])) {
      Object.assign(link, next.link);
      useShell.getState().setChannels(CAMERA_CHANNELS.filter((channel) => link[channel]));
      relink();
    } else Object.assign(link, next.link);
    for (const id of kept.keys()) if (!model.entries.some((entry) => entry.id === id)) kept.delete(id);
  }

  /**
   * Say the model to the shell. `quiet` is a tab added behind what the person is looking at (a file that finished
   * reading after they turned to another tab): the new tab's start page stays as it is.
   */
  function apply(quiet = false): void {
    applying = true;
    let onScreen: number[] = [];
    try {
      takeUp();
      const groups = orderedGroups(model);
      const showing = groups.map((group) => activeIndex(group.id)).filter((index) => index >= 0);
      onScreen = showing;
      const tree = layoutOf(model);
      const layout = tree ? mapLeaves(tree, (number) => activeIndex(groupId(number))) : null;
      const maximized = model.maximized ? activeIndex(model.maximized) : null;
      const shell = useShell.getState();
      // A new tab's start page puts every tab away, as choosing another tab does: no pane is laid out, placed on the
      // canvas or drawn behind it, so nothing of the last tab (its panel, its gizmo) shows through the page and its
      // scene costs no drawing (user, 2026-11-07: "when its in another tab, previous tab should not display, both for
      // the sake of memory and for look").
      const fresh = quiet && store.getState().fresh;
      const shown = shell.panes.map((_, index) => !fresh && showing.includes(index));

      // Where each pane's frames stand: the rail is as long as the longest run on screen.
      const length = Math.max(1, ...showing.map((index) => paneFrames(page.panes[index]).count));
      let moved = false;
      // Only the tabs on screen are placed on the rail; a tab put away keeps where it stood.
      for (const index of showing) {
        const entry = page.panes[index];
        const at = distribution === "normalize" ? spreadAt(paneFrames(entry).count, length) : undefined;
        const spread = distribution === "normalize";
        if (!sameAt(entry.at, at) || Boolean(entry.spread) !== spread) {
          entry.at = at;
          entry.spread = spread;
          moved = true;
        }
      }
      const key = JSON.stringify([showing, length, distribution]);
      if (key !== railKey) {
        railKey = key;
        replaceRail(sharedPlayhead(page, showing), runtime);
        moved = true;
      }
      pushed = { layout: layout ?? shell.layout, maximized };
      useShell.setState({ layout: layout ?? shell.layout, shown, maximized, workspace: card() });

      // The rail moves only what is on screen: every tab of the split showing, or with the playhead link off only
      // the focused one. A tab put away holds its own frame, as a browser's tab keeps its place, and the rail takes
      // up the frame of the tab that comes to show.
      const focusPane = activeIndex(model.focused);
      const riding = link.playhead ? showing : focusPane >= 0 ? [focusPane] : [];
      const ridingKey = riding.join();
      if (ridingKey !== railRiding) {
        const at = focusPane >= 0 ? paneStands(focusPane) : playheadAt();
        railRiding = ridingKey;
        setRail((pane) => riding.includes(pane));
        if (focusPane >= 0) {
          setMotion({ kind: "still", at });
          usePlayback.of(runtime).getState().setIndex(Math.round(at));
        }
        moved = true;
      }
      if (moved) resync();
    } finally {
      applying = false;
    }
    frame.toggleAttribute("data-empty", tabs.size === 0);
    // The loading sheet stays only over a tab still on screen.
    const settling = onScreen.map(index => paneToTab(index)).find(tab => tab?.status !== "ready")?.pane ?? null;
    const settles = quiet && store.getState().fresh ? null : settling;
    if (quiet) {
      store.setState({ ...view(), settling: settles });
    } else {
      // Anything done to the tabs (a file opened, a tab chosen) leaves the new tab's start page, and its loading sheet.
      frame.toggleAttribute("data-fresh", false);
      store.setState({ ...view(), fresh: false, settling: settles });
    }
    emit("change", engine.state());
  }

  // A hand on the page: a divider dragged, a caption double-clicked, Escape. Said back into the model.
  const stopShell = useShell.subscribe((state, previous) => {
    watchPanes();
    if (state.panes !== previous.panes) for (const tab of tabs.values()) {
      if (tab.status !== "building" || !state.panes[tab.index]?.ready) continue;
      const scene = madePaneScenes()[tab.index];
      if (!scene) continue;
      void currentViewerHandle(scene)?.viewer.compiled().then(() => {
        if (tabs.get(tab.pane) !== tab || tab.status === "ready") return;
        tab.status = "ready";
        store.setState(view());
        emit("change", engine.state());
      });
    }
    if (state.panes !== previous.panes) store.setState({ background: view().background });
    if (applying) return;
    let changed = false;
    if (state.layout !== pushed.layout && layoutOf(model)) {
      const groupOfIndex = (index: number) => {
        const tab = paneToTab(index);
        const group = tab ? groupOf(model, tab.pane) : undefined;
        return group ? groupNumber(group.id) : -1;
      };
      const back = mapLeaves(state.layout, groupOfIndex);
      const leaves = JSON.stringify(back).match(/"pane":-1/);
      if (!leaves) {
        model = setLayout(model, back);
        pushed = { ...pushed, layout: state.layout };
        changed = true;
      }
    }
    if (state.maximized !== pushed.maximized) {
      const tab = state.maximized === null ? undefined : paneToTab(state.maximized);
      const group = tab ? groupOf(model, tab.pane) : undefined;
      model = maximize(model, group?.id ?? null);
      pushed = { ...pushed, maximized: state.maximized };
      changed = true;
    }
    if (changed) {
      store.setState({ model });
      emit("change", engine.state());
    }
  });

  // ---- the panes' own events --------------------------------------------------------------------------------

  const watching = new Map<number, (() => void)[]>();
  function watchPanes(): void {
    madePaneScenes().forEach((scene, index) => {
      const pane = named.get(index);
      if (!scene || watching.has(index) || !pane || !tabs.has(pane)) return;
      watching.set(index, [
        usePlayback.of(scene).subscribe((now, before) => { if (now.index !== before.index) emit("frame", { pane, frame: now.index }); }),
        usePicked.of(scene).subscribe((now, before) => { if (now.atoms !== before.atoms) emit("selection", { pane, atoms: now.atoms }); }),
      ]);
    });
  }
  function unwatch(index: number): void {
    for (const stop of watching.get(index) ?? []) stop();
    watching.delete(index);
  }

  // ---- tabs ------------------------------------------------------------------------------------------------

  /** A pane for a scene already read: a new tab's, or a duplicate sharing another's. */
  function addPane(tab: Omit<Tab, "index" | "pane" | "frames" | "status">): Tab {
    const index = page.panes.length;
    sources[index] = tab.source;
    useShell.getState().addPane({ scene: tab.scene, title: tab.title, ...(tab.run ? changingPane(tab.scene, tab.run, dressFor(tab.id)) : {}) });
    const pane = `p${naming++}`;
    named.set(index, pane);
    const made: Tab = { ...tab, index, pane, status: "building", frames: paneFrames(page.panes[index]).count };
    tabs.set(made.pane, made);
    // A new tab opens at its first frame, wherever the rail of the tab showing stands.
    paneAlone(index, 0);
    if (options.theme) {
      // Made now, so the pane opens in the Workspace's theme rather than turning into it.
      const scene = paneScene(index)!;
      useScene.of(scene).getState().patch(themed(options.theme as ThemeName));
      useShell.getState().read(index, { background: useScene.of(scene).getState().settings.background });
    }
    return made;
  }

  type ReadTab = Omit<Tab, "index" | "pane" | "frames" | "status">;
  const reading = new Map<string, { controller: AbortController; users: Set<AbortSignal>; result: Promise<{ tab: ReadTab; ms: Record<string, number> }> }>();

  /** One read per path, shared by copies asked for while it is still opening. */
  async function read(path: string, ms: Record<string, number> = {}, caller = signal): Promise<ReadTab> {
    caller.throwIfAborted();
    const held = [...tabs.values()].find((tab) => tab.path === path && tab.scene);
    if (held) return { id: held.id, path, title: held.title, scene: held.scene, source: held.source, run: held.run };
    let job = reading.get(path);
    if (!job) {
      const controller = new AbortController();
      const result = (async () => {
        const cost: Record<string, number> = {};
        const began = performance.now();
        const opened = await host.open(path, controller.signal);
        cost.host = performance.now() - began;
        Object.assign(cost, opened.ms);
        try {
          controller.signal.throwIfAborted();
          if (!opened.scene.title?.trim()) opened.scene.title = opened.title;
          if (hasPieces(opened.scene)) {
            const loader = createRuntime({ __CAVITAS_SOURCE__: opened.source });
            const fetching = performance.now();
            try { await loadPieces(opened.scene, loader, controller.signal); } finally { disposeRuntime(loader); }
            cost.pieces = performance.now() - fetching;
          }
        } catch (error) { host.close(opened.id); throw error; }
        return { tab: { id: opened.id, path, title: opened.title, scene: opened.scene, source: opened.source, run: opened.run }, ms: cost };
      })();
      job = { controller, result, users: new Set() };
      reading.set(path, job);
    }
    const own = job;
    own.users.add(caller);
    const cancel = () => {
      own.users.delete(caller);
      if (own.users.size) return;
      own.controller.abort(caller.reason);
      if (reading.get(path) === own) reading.delete(path);
      void own.result.then(({ tab }) => {
        if (![...tabs.values()].some((other) => other.id === tab.id)) host.close(tab.id);
      }).catch(() => {});
    };
    caller.addEventListener("abort", cancel, { once: true });
    try {
      const loaded = await own.result;
      caller.throwIfAborted();
      Object.assign(ms, loaded.ms);
      return loaded.tab;
    } finally {
      caller.removeEventListener("abort", cancel);
      own.users.delete(caller);
      if (!own.users.size && reading.get(path) === own) reading.delete(path);
    }
  }

  /** A copy of tab `pane` in a new group against `side` of its own, at its camera (VS Code's Split). */
  function splitTab(pane: string, side: Side): string {
    const tab = tabNamed(pane);
    const group = groupOf(model, pane)!;
    if (!tab.scene) {
      const pending = engine.open(tab.path, { group: group.id });
      model = moveTab(model, `p${naming - 1}`, { group: group.id, side });
      apply();
      // open creates its record synchronously, before its returned promise is resolved.
      void pending;
      return `p${naming - 1}`;
    }
    const copy = addPane({ id: tab.id, path: tab.path, title: tab.title, scene: tab.scene, source: tab.source, run: tab.run });
    model = addTab(model, copy.pane, { group: group.id, side });
    apply();
    copyCamera(tab, copy);
    return copy.pane;
  }

  /** The tab's scene, made and drawn even while put away: something asked it a question. */
  function wake(tab: Tab): Runtime {
    if (!tab.scene || page.panes[tab.index]?.loading) throw new Error("the scene is still building; wait for the tab to finish opening");
    const made = madePaneScenes()[tab.index];
    if (made) return made;
    useShell.getState().read(tab.index, { woken: true });
    return paneScene(tab.index)!;
  }

  function tabNamed(pane: string): Tab {
    const tab = tabs.get(pane);
    if (!tab) throw new Error(`cavitas: the Workspace has no tab ${pane}; its tabs are ${[...tabs.keys()].join(", ") || "none"}`);
    return tab;
  }

  /** Resolves once a tab's pane has built and framed its first picture. */
  function paneReady(tab: Tab): Promise<Runtime> {
    const caller = tab.job?.signal ?? signal;
    return until(() => Boolean(tab.scene) && !page.panes[tab.index]?.loading, caller).then(() => {
      const scene = wake(tab);
      return until(() => useShell.getState().panes[tab.index]?.ready === true && !!currentViewerHandle(scene), caller).then(() => scene);
    });
  }

  /** Copy `from`'s camera onto `to` once `to` is up. */
  function copyCamera(from: Tab, to: Tab): void {
    const source = madePaneScenes()[from.index];
    const camera = source ? currentViewerHandle(source)?.camera() : undefined;
    if (camera) void paneReady(to).then((scene) => currentViewerHandle(scene)?.setCamera(camera)).catch(() => {});
  }

  function place(at: { group?: string; split?: "right" | "down" } | undefined): Place {
    return at?.split ? { group: at.group, side: at.split } : { group: at?.group };
  }

  function closeTab(pane: string): void {
    const tab = tabs.get(pane);
    const group = groupOf(model, pane);
    if (!tab || !group) return;
    const scene = madePaneScenes()[tab.index];
    const ready = tab.status === "ready" ? scene : undefined;
    closed.push({
      path: tab.path, group: group.id,
      camera: ready ? currentViewerHandle(ready)?.camera() : undefined,
      frame: ready ? frameIndex(ready) : 0,
    });
    tab.job?.abort(new DOMException("The tab was closed", "AbortError"));
    unwatch(tab.index);
    tabs.delete(pane);
    model = removeTab(model, pane);
    useShell.getState().closePane(tab.index);
    sources[tab.index] = undefined;
    apply();
    if (tab.id && ![...tabs.values()].some((other) => other.id === tab.id)) host.close(tab.id);
  }

  /**
   * Wait for a newly opened tab's first picture: the loading sheet over it fades away then, and `opened` says what
   * the open cost, by stage (`host`: the host's read; `pieces`: the large columns fetched; `pane`: the tab made;
   * `picture`: from the ask to the first picture, null if none came within the limit).
   */
  function settle(tab: Tab, path: string, began: number, ms: Record<string, number>): void {
    let stop = () => {};
    let finished = false;
    const finish = (picture: number | null) => {
      if (finished) return;
      finished = true;
      stop();
      if (picture !== null) tab.status = "ready";
      store.setState(view());
      if (store.getState().settling === tab.pane) store.setState({ settling: null });
      emit("opened", { pane: tab.pane, path, ms: { ...roundAll(ms), picture: picture === null ? null : Math.round(picture) } });
    };
    const drawn = () => tabs.get(tab.pane) === tab && useShell.getState().panes[tab.index]?.ready === true;
    const look = () => {
      if (!tabs.has(tab.pane)) return finish(null);
      if (!drawn()) return;
      const scene = madePaneScenes()[tab.index];
      const handle = scene ? currentViewerHandle(scene) : undefined;
      // Built and framed; the sheet goes once its programs are compiled and a picture can be shown.
      void (handle?.viewer.compiled() ?? Promise.resolve()).then(() => finish(performance.now() - began))
        .catch((error) => { finish(null); if (!tab.job?.signal.aborted) emit("error", error); });
      stop();
      stop = () => {};
    };
    const unsubscribe = useShell.subscribe(look);
    const limit = setTimeout(() => finish(null), 30_000);
    stop = () => { unsubscribe(); clearTimeout(limit); };
    look();
  }

  /**
   * Make the viewer once before anything is opened (user, 2026-11-05: "the moment the app launches, the viewer
   * component loads in background in preparation for new file opening"): the host's small warm-up structure is read
   * into a pane put away, built, its programs compiled on the page's one canvas, and then closed. The first file a
   * person opens finds the renderer, its programs and the code that builds a scene already made.
   */
  async function warmUp(): Promise<void> {
    if (!warm || !host.warm) return;
    let id: string | undefined;
    let index = -1;
    try {
      const opened = await host.warm();
      id = opened.id;
      signal.throwIfAborted();
      if (!opened.scene.title?.trim()) opened.scene.title = opened.title;
      index = page.panes.length;
      sources[index] = opened.source;
      useShell.getState().addPane({ scene: opened.scene, title: opened.title });
      paneAlone(index, 0);
      useShell.getState().read(index, { woken: true });
      await new Promise<void>((resolve) => {
        const limit = setTimeout(resolve, 20_000);
        const unsubscribe = useShell.subscribe(look);
        function look() {
          if (useShell.getState().panes[index]?.ready !== true) return;
          unsubscribe();
          const scene = madePaneScenes()[index];
          const handle = scene ? currentViewerHandle(scene) : undefined;
          void (handle?.viewer.compiled() ?? Promise.resolve()).then(() => { clearTimeout(limit); resolve(); });
        }
        look();
      });
    } catch (error) {
      if (!signal.aborted) console.warn("cavitas: the viewer's warm-up did not finish", error);
    } finally {
      if (!signal.aborted && index >= 0 && useShell.getState().panes[index]) {
        useShell.getState().closePane(index);
        sources[index] = undefined;
      }
      if (id) host.close(id);
    }
  }

  const abort = (error: unknown) => {
    if (!signal.aborted) emit("error", error);
    throw error;
  };

  const engine: WorkspaceEngine = {
    ready: Promise.resolve(),
    async open(path, at) {
      const began = performance.now();
      const wasFresh = store.getState().fresh;
      const ms: Record<string, number> = {};
      const pane = `p${naming++}`;
      const index = page.panes.length;
      const job = new AbortController();
      const tab: Tab = { pane, index, id: "", path, title: fileName(path), frames: 1, status: "loading", job,
        scene: undefined as unknown as SceneDocument };
      tabs.set(pane, tab);
      named.set(index, pane);
      useShell.getState().addPane({ scene: {} as SceneDocument, title: tab.title, loading: true });
      paneAlone(index, 0);
      model = addTab(model, pane, place(at));
      apply();
      ms.asked = performance.now() - began;
      // A tab is state, never a side effect of constructing its scene. The job is told when the tab goes.
      void (async () => {
        try {
          const loaded = await read(path, ms, job.signal);
          job.signal.throwIfAborted();
          const placed = performance.now();
          Object.assign(tab, loaded, { status: "building" });
          sources[index] = loaded.source;
          Object.assign(page.panes[index], { scene: loaded.scene,
            ...(loaded.run ? changingPane(loaded.scene, loaded.run, dressFor(loaded.id)) : {}) });
          tab.frames = paneFrames(page.panes[index]).count;
          // Publish the rail and the tab's state separately from mounting its scene. React's external-store
          // notifications otherwise join both trees and all their effects into one uninterruptible task.
          apply(true);
          await yieldPage(job.signal);
          page.panes[index].loading = false;
          useShell.getState().read(index, { loading: false });
          ms.pane = performance.now() - placed;
          emit("read", { pane, path, ms: roundAll(ms) });
          settle(tab, path, began, ms);
        } catch (error) {
          const cancelled = job.signal.aborted;
          if (tabs.get(pane) === tab) closeTab(pane);
          if (!cancelled && wasFresh) engine.newTab(true);
          if (!cancelled) emit("error", error);
        }
      })();
      return pane;
    },
    async drop(paths, point) {
      const target = controller.groupRects().find(({ rect }) => zoneAt(rect, point) !== null);
      const zone = target ? zoneAt(target.rect, point) : null;
      const opened: string[] = [];
      for (const [index, path] of paths.entries()) {
        if (index === 0 && target && zone && zone !== "middle") {
          const tab = addPane(await read(path).catch(abort));
          model = addTab(model, tab.pane, { group: target.group, side: zone });
          apply();
          opened.push(tab.pane);
        } else {
          // Each after the last, so the files stand in the strip in the order they were dropped.
          const group = index === 0 ? target?.group : groupOf(model, opened[opened.length - 1])?.id;
          opened.push(await engine.open(path, group ? { group } : undefined));
        }
      }
      return opened;
    },
    close: closeTab,
    focus(pane) {
      tabNamed(pane);
      model = focusTab(model, pane);
      apply();
    },
    newTab(show = true) {
      frame.toggleAttribute("data-fresh", show);
      store.setState({ fresh: show });
      // Said to the shell quietly, so the start page stays: its panes are put away, or shown again when it closes.
      apply(true);
    },
    newWindow(pane) {
      tabNamed(pane);
      emit("change", { request: "new-window", pane });
    },
    split(pane, direction) {
      splitTab(pane, direction);
    },
    breakSplit(pane) {
      tabNamed(pane);
      model = breakSplit(model, pane);
      apply();
    },
    async duplicate(pane) {
      const tab = tabNamed(pane);
      const group = groupOf(model, pane)!;
      if (!tab.scene) return engine.open(tab.path, { group: group.id });
      const copy = addPane({ id: tab.id, path: tab.path, title: tab.title, scene: tab.scene, source: tab.source, run: tab.run });
      // A lone tab just after the tab's own place in the strip.
      model = addTab(model, copy.pane, { group: group.id });
      apply();
      copyCamera(tab, copy);
      return copy.pane;
    },
    async reopenClosed() {
      const last = closed.pop();
      if (!last) return null;
      const group = model.groups.some((record) => record.id === last.group) ? last.group : undefined;
      const pane = await engine.open(last.path, group ? { group } : undefined);
      const tab = tabNamed(pane);
      void paneReady(tab).then(async (scene) => {
        if (last.camera) currentViewerHandle(scene)?.setCamera(last.camera);
        if (last.frame > 0 && last.frame < frameCount(scene)) await engine.pane(pane).seek(last.frame);
      }).catch(() => {});
      return pane;
    },
    set(patch) {
      if (patch.distribution) distribution = patch.distribution;
      if (patch.link) {
        Object.assign(link, patch.link);
        useShell.getState().setChannels(CAMERA_CHANNELS.filter((channel) => link[channel]));
        relink();
      }
      apply();
    },
    state() {
      return freeze({
        groups: stripGroups(model).map((group) => ({ id: group.id, tabs: group.tabs.slice(), active: group.active })),
        layout: publicLayout(layoutOf(model)),
        strip: model.entries.map((entry) => ({
          id: entry.id,
          tabs: entryGroups(model, entry).flatMap((group) => group.tabs),
          layout: publicLayout(entry.layout),
        })),
        showing: model.showing,
        tabs: allTabs(model).map((pane) => {
          const tab = tabs.get(pane)!;
          const scene = madePaneScenes()[tab.index];
          return { pane, id: tab.id, title: tab.title, status: tab.status, frame: scene ? frameIndex(scene) : 0, frames: tab.frames };
        }),
        distribution,
        link: { ...link },
        focused: focusedTab(model),
        newTab: store.getState().fresh,
      });
    },
    pane(pane) {
      const tab = tabNamed(pane);
      const made = () => madePaneScenes()[tab.index];
      return {
        layers: {
          async set(id, description) { await layersFor(wake(tab)).set(id, description); },
          async update(id, patch) { await layersFor(wake(tab)).update(id, patch); },
          async remove(id) { await layersFor(wake(tab)).remove(id); },
        },
        snapshot() {
          const scene = made();
          return freeze(structuredClone({
            camera: (scene && currentViewerHandle(scene)?.camera()) ?? (scene ? useCamera.of(scene).getState().frame : { angles: [0, 0, 0], offset: [0, 0, 0], zoom: 1 }),
            ...(scene ? { layers: layersFor(scene).snapshot() } : {}),
            frame: scene ? frameIndex(scene) : 0,
            settings: scene ? useScene.of(scene).getState().settings : SettingsSchema.parse({ ...tab.scene?.style }),
          })) as Readonly<ViewState>;
        },
        set(patch) {
          const scene = wake(tab);
          if (patch.layers) void layersFor(scene).replace(patch.layers).catch(error => emit("error", error));
          if (patch.settings) useScene.of(scene).getState().patch(patch.settings);
          if (patch.camera || patch.frame !== undefined) {
            void paneReady(tab).then(() => {
              if (patch.camera) currentViewerHandle(scene)?.setCamera(patch.camera);
              if (patch.frame !== undefined) playheadOf(scene).step(patch.frame);
            }).catch(() => {});
          }
        },
        async seek(frame, caller) {
          caller?.throwIfAborted();
          const scene = await paneReady(tab);
          if (!Number.isInteger(frame) || frame < 0 || frame >= Math.max(1, frameCount(scene))) {
            throw new RangeError(`cavitas: frame ${frame} is outside tab ${pane}, which has ${frameCount(scene)}`);
          }
          playheadOf(scene).step(frame);
          await until(() => {
            caller?.throwIfAborted();
            const stream = sceneFrames(scene)?.stream;
            return frameIndex(scene) === frame && (!stream || stream.exact(frame)) && !usePlayback.of(scene).getState().preview;
          }, signal);
        },
        automation: () => automationFor(wake(tab)),
      };
    },
    replaceScene(pane, scene) {
      const tab = tabs.get(pane);
      if (tab) useScene.of(wake(tab)).getState().setDocument(scene);
    },
    model() {
      return structuredClone(model);
    },
    adopt(next) {
      const missing = allTabs(next).filter((pane) => !tabs.has(pane));
      if (missing.length) throw new Error(`cavitas: the strip names tabs this Workspace has not opened: ${missing.join(", ")}`);
      model = structuredClone(next);
      apply();
      emit("change", engine.state());
    },
    inset(left) {
      frame.style.setProperty("--ws-inset", `${Math.max(0, left)}px`);
    },
    insetEnd(right) {
      frame.style.setProperty("--ws-inset-end", `${Math.max(0, right)}px`);
    },
    rect(pane) {
      const tab = tabs.get(pane);
      const element = tab ? stage.querySelector<HTMLElement>(`.shell-pane[data-pane="${tab.index}"]`) : null;
      const box = element?.getBoundingClientRect();
      return box && box.width > 0 && box.height > 0 ? box : null;
    },
    command(pane, method, params) {
      const tab = tabs.get(pane);
      if (!tab) return { error: `the Workspace has no tab ${pane}`, fix: "cavitas viewing  # the Workspace's tabs" };
      if (tab.status !== "ready") return { error: "the scene is still building", fix: "wait for the tab to finish opening; cavitas state shows its status" };
      return carryOut({ seq: 0, id: "", method, params }, wake(tab));
    },
    dispose() {
      for (const tab of tabs.values()) {
        tab.job?.abort(new DOMException("The Workspace was disposed", "AbortError"));
        useShell.getState().closePane(tab.index);
      }
      for (const id of new Set([...tabs.values()].map((tab) => tab.id).filter(Boolean))) host.close(id);
      tabs.clear();
      stopShell();
      for (const index of [...watching.keys()]) unwatch(index);
      window.removeEventListener("keydown", onKey, true);
      chromeRoot.unmount();
      shellRoot.unmount();
      for (const scene of madePaneScenes()) if (scene) disposeRuntime(scene);
      provideCavitySearch(null);
      provideCavityFollow(null);
      disposeRuntime(runtime);
      pageCanvas()?.dispose();
      frame.remove();
      style.remove();
    },
  };

  // ---- the chrome ------------------------------------------------------------------------------------------

  const controller: Controller = {
    store,
    options,
    canRequestOpen: typeof host.requestOpen === "function",
    requestOpen: () => host.requestOpen?.(),
    newTab: (show) => engine.newTab(show),
    canForgetRecent: typeof host.forgetRecent === "function",
    forgetRecent: (path) => void host.forgetRecent?.(path).then((recent) => store.setState({ recent })).catch((error) => emit("error", error)),
    ask: (question) => host.ask
      ? host.ask(question)
      : Promise.resolve(window.confirm([question.message, question.detail].filter(Boolean).join("\n\n")) ? 0 : question.choices.length - 1),
    open: (path) => void engine.open(path).catch(() => {}),
    focus: (pane) => engine.focus(pane),
    close: (pane) => engine.close(pane),
    closeOthers(pane) {
      for (const other of allTabs(model)) if (other !== pane) closeTab(other);
      engine.focus(pane);
    },
    split: (pane, side) => void splitTab(pane, side),
    duplicate: (pane) => void engine.duplicate(pane),
    newWindow: (pane) => emit("change", { request: "new-window", pane }),
    moveEntry(entry, index) {
      model = moveEntry(model, entry, index);
      apply();
    },
    breakSplit: (pane) => engine.breakSplit(pane),
    move(pane, at) {
      model = moveTab(model, pane, at);
      apply();
    },
    groupRects() {
      return orderedGroups(model).flatMap((group) => {
        const tab = tabOf(group.active);
        const element = tab ? stage.querySelector<HTMLElement>(`.shell-pane[data-pane="${tab.index}"]`) : null;
        return element && tab ? [{ group: group.id, title: tab.title, rect: element.getBoundingClientRect() }] : [];
      });
    },
  };
  // Find cavities, answered by the host (the Mac app's own Python) for the tab whose pane asks.
  // What each tab's cavities on screen were searched as, which following them through the frames repeats.
  const searchedAs = new Map<string, CavitySearchRequest>();
  // A run whose cell changes, by file: the search its frames' cavities come from, and the track once followed.
  const followedRuns = new Map<string, { reference: SceneDocument; track: CavityTrackDocument | null; asked: number }>();
  let following = 0;
  const tabOfScene = (scene: Runtime) => [...tabs.values()].find((candidate) => madePaneScenes()[candidate.index] === scene);
  if (host.searchCavities) {
    const search = host.searchCavities.bind(host);
    provideCavitySearch(async (request, scene) => {
      const tab = tabOfScene(scene);
      if (!tab) return { ok: false, error: "this pane has closed" };
      const asked: CavitySearchRequest = {
        path: tab.path,
        // A run whose cell changes is a set of frames: the member on screen is the frame.
        frame: request.index ?? usePlayback.of(scene).getState().index,
        ...(request.minRadius === undefined ? {} : { minRadius: request.minRadius }),
        ...(request.minSeparation === undefined ? {} : { minSeparation: request.minSeparation }),
        ...(request.accuracy === undefined ? {} : { accuracy: request.accuracy }),
      };
      const answer = await search(tab.id, asked);
      if (!answer.ok || !answer.fields) return { ok: false, error: answer.error ?? "the search gave nothing back" };
      searchedAs.set(tab.id, asked);
      const document = { ...useScene.of(scene).getState().base, ...answer.fields } as SceneDocument;
      if (tab.run && host.followCavities) {
        const run = { reference: document, track: null, asked: ++following };
        followedRuns.set(tab.id, run);
        void followRun(tab, scene, asked, run);
      }
      return { ok: true, document };
    });
  }

  /** Each frame of the run a tab opened, dressed with the cavities followed through it (`dressedFrame`). */
  function dressFor(id: string): (frame: SceneDocument, index: number, damping?: number) => SceneDocument {
    return (frame, index, damping) => dressedFrame(frame, index, id, followedRuns.get(id),
      damping === undefined ? undefined : damping <= 1 ? 0 : damping);
  }

  /**
   * Follow a run whose cell changes through its frames, 16 at a time, in the search its cavities on screen came from,
   * then dress the frame on screen with the track; every frame reached afterwards is dressed as it arrives.
   */
  async function followRun(tab: Tab, scene: Runtime, asked: CavitySearchRequest,
    run: { reference: SceneDocument; track: CavityTrackDocument | null; asked: number }): Promise<void> {
    const follow = host.followCavities!.bind(host);
    const total = tab.run!.count;
    const current = () => followedRuns.get(tab.id) === run && tabs.has(tab.pane);
    const searching = useCavitySearch.of(scene);
    searching.setState({ following: true, progress: { done: 0, total } });
    const stop = (error?: string) => {
      if (current()) searching.setState({ following: false, progress: null });
      if (error) notifyFailure(error, scene);
    };
    for (let start = 0; start < total; start += 16) {
      const end = Math.min(total, start + 16);
      const kept = await follow(tab.id, { ...asked, step: { follow: [start, end] } });
      if (!current()) return;
      if (!kept.ok) return stop(kept.error ?? "the frames were not searched");
      searching.setState({ progress: { done: end, total } });
    }
    const linked = await follow(tab.id, { ...asked, step: { track: true } });
    if (!current()) return;
    if (!linked.ok || !linked.cavityTrack) return stop(linked.error ?? "the cavities were not followed through the frames");
    run.track = linked.cavityTrack;
    const set = selectionOf(scene);
    if (set) set.documents.forEach((held, index) => {
      if (held) set.documents[index] = dressedFrame(held, index, tab.id, run, motionDamping(useScene.of(scene).getState().settings));
    });
    const cursor = useSelection.of(scene).getState().cursor;
    const showing = useScene.of(scene).getState();
    if (showing.base.selectionRun === tab.id) showing.setDocument(dressedFrame(showing.base, cursor, tab.id, run, motionDamping(showing.settings)));
    stop();
  }
  // Following those cavities through the run's frames, in the same search (`spec/rendering/cavities.md`).
  if (host.followCavities) {
    const follow = host.followCavities.bind(host);
    provideCavityFollow(async (step, scene) => {
      const tab = tabOfScene(scene);
      const asked = tab ? searchedAs.get(tab.id) : undefined;
      if (!tab || !asked) return { ok: false, error: "these cavities were not searched in this pane" };
      return follow(tab.id, { ...asked, step });
    });
  }
  const chromeRoot: Root = createRoot(chrome);
  chromeRoot.render(<WorkspaceChrome controller={controller} />);
  if (host.recent) void host.recent().then((recent) => store.setState({ recent })).catch((error) => emit("error", error));

  // ---- keys: CmdOrCtrl, the Workspace's own ------------------------------------------------------------------

  function onKey(event: KeyboardEvent): void {
    const path = event.composedPath();
    if (!path.includes(el) && event.target !== document.body && event.target !== document.documentElement) return;
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    const showing = focusedTab(model);
    let used = true;
    if (event.key === "Tab" && event.ctrlKey && !event.metaKey && !event.altKey) {
      model = stepTab(model, event.shiftKey ? -1 : 1);
      apply();
    } else if (!mod || event.altKey) used = false;
    else if (event.key.toLowerCase() === "t" && event.shiftKey) void engine.reopenClosed();
    else if (event.key.toLowerCase() === "t") engine.newTab();
    else if (event.key.toLowerCase() === "o" && !event.shiftKey) host.requestOpen?.();
    else if (event.key.toLowerCase() === "w" && !event.shiftKey) {
      if (store.getState().fresh) engine.newTab(false);
      else if (showing) closeTab(showing);
    } else if (/^[1-9]$/.test(event.key) && !event.shiftKey) {
      model = selectTab(model, Number(event.key));
      apply();
    } else if (event.key === "\\" || event.code === "Backslash") {
      if (showing) engine.split(showing, "right");
    } else used = false;
    if (used) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
  window.addEventListener("keydown", onKey, true);

  // A press in a group focuses it: its tab is the one keys, the strip and (with the playhead link off) the rail
  // act on. Hovering does not.
  stage.addEventListener("pointerdown", (event) => {
    const element = event.composedPath().find((node) => node instanceof HTMLElement && node.matches(".shell-pane[data-pane]")) as HTMLElement | undefined;
    const tab = element ? paneToTab(Number(element.dataset.pane)) : undefined;
    const group = tab ? groupOf(model, tab.pane) : undefined;
    if (tab && group && group.id !== model.focused) engine.focus(tab.pane);
  }, true);

  apply();
  // Made once the window has shown its strip and is otherwise idle.
  if (warm) {
    const idle = (window as { requestIdleCallback?: (fn: () => void, options?: { timeout: number }) => number }).requestIdleCallback;
    const start = () => void warmUp();
    if (idle) idle(start, { timeout: 1500 });
    else setTimeout(start, 300);
  }
  return engine;
}

const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const roundAll = (ms: Record<string, number>) => Object.fromEntries(Object.entries(ms).map(([key, value]) => [key, Math.round(value)]));
