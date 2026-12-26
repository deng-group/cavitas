import { mountWorkspace, type SceneDocument, type WorkspaceHandle, type WorkspaceHost } from "cavitas";
import { staticSource } from "cavitas/core";
import "cavitas/viewer.css";
import { tauri, invoke, choose, isMac, isWindows, isFirstWindow } from "./bridge";
import { CAPTION_ROOM, startCaption } from "./caption";
import { startKeys } from "./keys";
import { startAgent, startCloudApp, lastAction } from "./agent";
import { diagnostics } from "./diagnostics";
import { isFeature, startFeatures } from "./features";
import { compute } from "./feature-host";
import { cloudView, openedPaths as paths } from "./link";
import { followTone, notice, problem, sheet } from "./notice";
import "./styles.css";
import { openBesidePage } from "./open-worker";

/**
 * The app is the studio's Workspace in a window (`spec/desktop/app.md`): the Rust session opens and serves each
 * file, the Workspace holds the tabs, columns and links, and this file joins the two with the menu bar, Finder and
 * the agent carrier. It owns no viewer state of its own.
 */

interface Opened { id: string; sites: number; path: string; recents: string[]; variableCell: boolean; frameCount: number; run?: string; ms?: Record<string, number> }

const runs = new Map<string, { run: string; sites: number }>();
/** The sessions of runs whose cell changes: a scene a frame, asked for as the playhead reaches it. */
const changing = new Set<string>();
/** Paths of tabs moved here from another window, to the session that window opened: adopted, never read again. */
const handed = new Map<string, string>();

/** A notebook's linked view, as the app is handed it: the session's address on loopback (`spec/desktop/app.md`). */
const LINKED = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/(cavitas-[0-9a-f]{10})\/$/;

/**
 * Read a notebook's linked view from its session's `data` route and open it as a tab the app draws with its own
 * logic; its large columns and frames come from the session's `frames` route as the app needs them.
 */
async function openLinked(address: string, name: string) {
  const answer = await fetch(`${address}data`, { cache: "no-store" }).catch(() => null);
  if (!answer?.ok) throw new Error(`the notebook's view at ${address} did not answer; it may have closed, so open its window again from the notebook`);
  const data = (await answer.json()) as { title?: string; scene: SceneDocument };
  return { id: `linked:${address}`, title: data.title?.trim() || name, scene: data.scene };
}

const host: WorkspaceHost = {
  async open(path, signal) {
    const viewed = cloudView(path);
    if (viewed) return { id: `linked:${path}`, title: viewed.title?.trim() || path.split("/").at(-2)!, scene: viewed.scene as SceneDocument };
    const linked = LINKED.exec(path);
    if (linked) return openLinked(path, linked[2]);
    let topology: string | undefined;
    if (path.toLowerCase().endsWith(".xtc")) {
      [topology] = await choose(`Topology for ${path.split(/[\\/]/).at(-1)}`);
      if (!topology) throw new Error(`${path} is an XTC trajectory, which needs its topology; none was chosen`);
    }
    const adopting = handed.get(path);
    handed.delete(path);
    signal?.throwIfAborted();
    const request = crypto.randomUUID();
    let opened: Opened | undefined;
    const cancel = () => { void invoke("cancel_open", { request }); if (opened) void invoke("close_file", { id: opened.id }); };
    signal?.addEventListener("abort", cancel, { once: true });
    let loaded: Awaited<ReturnType<typeof openBesidePage>>;
    const started = performance.now();
    let hostMs = 0;
    try {
      opened = adopting ? await invoke<Opened>("adopt_file", { id: adopting }) : await invoke<Opened>("open_file", { path, topology, request });
      hostMs = performance.now() - started;
      signal?.throwIfAborted();
      loaded = await openBesidePage(tauri.core.convertFileSrc(opened.id, "cavitas"), opened.path.split(/[\\/]/).at(-1)!, signal);
      signal?.throwIfAborted();
    } catch (error) {
      if (opened) void invoke("close_file", { id: opened.id });
      throw error;
    } finally { signal?.removeEventListener("abort", cancel); void invoke("finish_open", { request }); }
    runs.set(opened.id, { run: opened.run ?? "", sites: opened.sites });
    if (!opened.run) void followIdentity(opened.id, opened.path);
    paths.set(opened.id, opened.path);
    const id = opened.id;
    // A run whose cell changes is stepped from the left list like any run: its frames are scenes, asked for here.
    const run = opened.variableCell ? { count: opened.frameCount, scene: (frame: number, options?: { cellDamping: number }) =>
      invoke<SceneDocument>("seek_file", { id, frame, damping: options?.cellDamping ?? 1 }) } : undefined;
    if (run) changing.add(id);
    return { id, title: opened.path.split(/[\\/]/).at(-1)!, scene: loaded.scene, source: staticSource(tauri.core.convertFileSrc(id, "cavitas")), run,
      ms: { ...opened.ms, ...loaded.ms, host: hostMs } };
  },
  close(id) {
    if (id.startsWith("linked:")) return;
    runs.delete(id);
    changing.delete(id);
    paths.delete(id);
    void invoke("close_file", { id });
  },
  // The viewer built once at launch, from a small framework the app carries (`spec/desktop/workspace.md`).
  async warm() {
    const opened = await invoke<{ id: string; scene: SceneDocument; title: string }>("warm_file");
    return { id: opened.id, title: opened.title, scene: opened.scene, source: staticSource(tauri.core.convertFileSrc(opened.id, "cavitas")) };
  },
  requestOpen() { void openChosen(); },
  recent: () => invoke<string[]>("recent_files"),
  forgetRecent: (path) => invoke<string[]>("forget_recent", { path }),
  // What a feature asks its Python for, Find cavities among it, runs in a Python of the Mac's own.
  compute,
  // The system's own alert, the default answer first and cancel last (`spec/desktop/workspace.md`).
  async ask({ message, detail, choices }) {
    const [yes, no = "Cancel", cancel = "Cancel"] = choices;
    const buttons = choices.length >= 3 ? { YesNoCancelCustom: [yes, no, cancel] } : { OkCancelCustom: [yes, no] };
    const taken = await invoke<string>("plugin:dialog|message", { title: message, message: detail ?? "", kind: "warning", buttons });
    const at = choices.indexOf(taken);
    return at < 0 ? choices.length - 1 : at;
  },
};

/**
 * The run's identity arrives behind the open (`spec/desktop/launch.md`): the RunId is asked for until the hash is
 * done, and a cache the session refused is said once, with its remedy. Nothing else waits on it.
 */
async function followIdentity(id: string, path: string): Promise<void> {
  for (;;) {
    if (!runs.has(id)) return;
    const state = await invoke<{ run: string | null; pending: boolean; cacheRefused: string | null }>("file_identity", { id }).catch(() => null);
    if (!state) return;
    if (!state.pending) {
      const held = runs.get(id);
      if (held && state.run) held.run = state.run;
      if (state.cacheRefused) notice(`${path.split(/[\\/]/).at(-1)}: its stored frames were not reused (${state.cacheRefused})`, "warning");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

const root = document.querySelector<HTMLElement>("#workspace")!;
if (isWindows) startKeys((id) => chosen(id));
/** What the window itself stands at the strip's end: its caption buttons on Windows. */
const endRoom = isWindows ? CAPTION_ROOM : 0;
const workspace: WorkspaceHandle = mountWorkspace(root, host, {
  glass: "native",
  warm: true,
  strip: { insetLeft: isMac ? 78 : 0, insetRight: endRoom, height: isWindows ? 32 : undefined, attributes: { "data-tauri-drag-region": "" } },
});

if (isWindows) void workspace.ready.then(() => startCaption(root));
void workspace.ready.then(() => followTone(root.shadowRoot!));

// Fullscreen, the window's buttons are gone, so the tabs start at the left edge (user, 2026-11-05: "when it
// fullscreen tab should align left"); the system resizes the window on the way in and out.
if (isMac) {
  const own = tauri.window.getCurrentWindow();
  const follow = async () => workspace.inset((await own.isFullscreen().catch(() => false)) ? 0 : 78);
  void own.onResized(() => void follow());
  void follow();
}

// An open the person stopped (its tab closed while it read) is not a failure.
const fail = (error: unknown) => {
  if ((error as Error)?.name === "AbortError") return;
  problem(String((error as Error)?.message ?? error));
};
workspace.on("error", fail);

const installFeature = startFeatures(workspace);

async function openAll(list: string[], at?: Parameters<WorkspaceHandle["open"]>[1]) {
  for (const path of list) {
    if (isFeature(path)) {
      await installFeature(path);
      continue;
    }
    // A notebook's view the app already shows is brought forward, not opened twice.
    const shown = workspace.state().tabs.find((tab) => tab.id === `linked:${path}`);
    if (shown) workspace.focus(shown.pane);
    else await workspace.open(path, at).catch(fail);
  }
}
async function openChosen() {
  await openAll(await choose("Open", true));
}

const focused = () => workspace.state().focused;
const tabOf = (pane: string | null) => workspace.state().tabs.find((tab) => tab.pane === pane);

async function saveImage() {
  const pane = focused();
  if (!pane) return;
  const automation = workspace.pane(pane).automation() as { capture(): Promise<string> } | undefined;
  if (!automation) return;
  const png = await automation.capture();
  const path = await invoke<string | null>("plugin:dialog|save", { options: { defaultPath: `${tabOf(pane)?.title ?? "cavitas"}.png`, filters: [{ name: "PNG image", extensions: ["png"] }] } });
  if (path) { await invoke("save_image", { path, png }); notice(`Saved ${path.split(/[\\/]/).at(-1)}`); }
}

async function exportStatic() {
  const tab = tabOf(focused());
  if (!tab) return;
  const path = await invoke<string | null>("plugin:dialog|save", { options: { title: "Static export folder", defaultPath: "cavitas-export" } });
  if (!path) return;
  await invoke("export_static", { id: tab.id, path });
  notice(`Exported ${path.split(/[\\/]/).at(-1)}`);
}

function toggleLink(channel: "rotation" | "pan" | "zoom" | "playhead") {
  workspace.set({ link: { [channel]: !workspace.state().link[channel] } });
}

function stepTab(by: number) {
  const { tabs } = workspace.state();
  const at = tabs.findIndex((tab) => tab.pane === focused());
  if (tabs.length) workspace.focus(tabs[(at + by + tabs.length) % tabs.length].pane);
}

/** A tab handed to a new window: its file, camera, frame and settings; the session goes with it, unread. */
interface Handed { id: string; path: string; camera: unknown; frame: number; settings: Record<string, unknown> }

async function moveToWindow(pane: string) {
  const tab = tabOf(pane);
  const path = tab && paths.get(tab.id);
  if (!tab || !path) return;
  const state = await workspace.command(pane, "view.state", {});
  const shown = "error" in state ? null : (state.result as { camera: unknown; frame: number });
  const automation = workspace.pane(pane).automation() as { settings(): Record<string, unknown> } | undefined;
  const handing: Handed = { id: tab.id, path, camera: shown?.camera ?? null, frame: shown?.frame ?? 0, settings: automation?.settings() ?? {} };
  await invoke("move_to_window", { tabs: [handing] });
  workspace.close(pane);
}

/** Open what another window handed this one, as it stood there. */
async function takeHanded() {
  for (const tab of await invoke<Handed[]>("take_handed")) {
    handed.set(tab.path, tab.id);
    const pane = await workspace.open(tab.path).catch((error: unknown) => { fail(error); return null; });
    if (!pane) continue;
    const { settings, camera } = tab;
    workspace.command(pane, "view.set", { settings, ...(camera ? { camera } : {}) });
    if (changing.has(tab.id) && tab.frame) await workspace.pane(pane).seek(tab.frame).catch(fail);
    else if (tab.frame) workspace.command(pane, "view.set", { frame: tab.frame });
  }
}

const MENU: Record<string, () => unknown> = {
  "new-tab": () => workspace.newTab(),
  open: openChosen,
  "close-tab": () => {
    if (workspace.state().newTab) return workspace.newTab(false);
    const pane = focused();
    if (pane) workspace.close(pane);
  },
  "reopen-tab": () => workspace.reopenClosed(),
  "save-image": saveImage,
  "export-static": exportStatic,
  "split-right": () => { const pane = focused(); if (pane) workspace.split(pane, "right"); },
  "split-down": () => { const pane = focused(); if (pane) workspace.split(pane, "down"); },
  "frames-leading": () => workspace.set({ distribution: "leading" }),
  "frames-normalize": () => workspace.set({ distribution: "normalize" }),
  "link-rotation": () => toggleLink("rotation"),
  "link-pan": () => toggleLink("pan"),
  "link-zoom": () => toggleLink("zoom"),
  "link-playhead": () => toggleLink("playhead"),
  "next-tab": () => stepTab(1),
  "previous-tab": () => stepTab(-1),
  "toggle-panel": () => {
    const pane = focused();
    const automation = pane ? (workspace.pane(pane).automation() as { setPanel(open: boolean): void; settings(): { panelOpen?: boolean } } | undefined) : undefined;
    automation?.setPanel(!automation.settings().panelOpen);
  },
  "new-window": () => { const pane = focused(); if (pane) return moveToWindow(pane); },
  "agent-manual": async () => sheet("Agent manual", await invoke<string>("agent_manual")),
  "install-agent-tools": async () => {
    const done = await invoke<{ cli: string; kept: string | null; skill: string }>("install_agent_tools");
    notice(done.kept
      ? `Kept the cavitas already at ${done.kept}, which answers the same commands; installed the skill at ${done.skill}`
      : `Installed the command cavitas at ${done.cli} and the skill at ${done.skill}`);
  },
  graphics: async () => sheet("Graphics", Object.entries(await diagnostics()).map(([name, value]) => `${name}: ${typeof value === "object" ? JSON.stringify(value) : String(value)}`).join("\n")),
};
function chosen(id: string): void {
  void Promise.resolve(MENU[id]?.()).catch(fail);
}
void tauri.event.listen<string>("menu", ({ payload }) => chosen(payload));

// Finder's drop: a feature's zip is installed; a structure on a group's edge it splits, in its middle it joins that group (`spec/desktop/workspace.md`).
void tauri.event.listen<{ paths: string[]; position: { x: number; y: number } }>("tauri://drag-drop", ({ payload }) => {
  const scale = window.devicePixelRatio || 1;
  for (const path of payload.paths.filter(isFeature)) void installFeature(path);
  const paths = payload.paths.filter((path) => !isFeature(path));
  if (paths.length) void workspace.drop(paths, { x: payload.position.x / scale, y: payload.position.y / scale }).catch(fail);
});

// Paths the system asked the app to open, at launch and afterwards.
const takePending = async () => openAll(await invoke<string[]>("take_pending_paths"));
void tauri.event.listen("open-paths", () => { void takePending(); });

// The agent's mark in the tab strip: monochrome, saying what an agent last did.
const mark = document.querySelector<HTMLElement>("#agent-mark")!;
// Its label says what it is for a moment when an agent acts after a quiet spell, or comes for the first time.
const TELL_FOR_MS = 2600;
const QUIET_MS = 30_000;
let lastHeard = 0;
let telling = 0;
/** The agent's mark at the strip's end, 28 px and its 8 px margin: the new-tab button stops short of it once it shows. */
const MARK_ROOM = 36;
/** The mark's words slide out over the strip where nothing stands there; else they come under the strip, over no tab. */
function placeWords(): void {
  const tabs = root.shadowRoot?.querySelector(".ws-tabs")?.getBoundingClientRect();
  const words = mark.querySelector<HTMLElement>(".agent-mark-label")!;
  // The new-tab button after the tabs, 32 px with its margin, and 8 px of air.
  mark.toggleAttribute("data-below", (tabs?.right ?? 0) + 40 + words.offsetWidth > mark.getBoundingClientRect().left);
}
mark.addEventListener("pointerenter", placeWords);
mark.addEventListener("focus", placeWords);
window.addEventListener("resize", placeWords);
lastAction.listeners.add((text) => {
  if (mark.hidden) workspace.insetEnd(endRoom + MARK_ROOM);
  mark.hidden = false;
  mark.setAttribute("aria-label", `An agent is using cavitas. Last: ${text}`);
  placeWords();
  mark.dataset.pulse = String(Date.now());
  const now = Date.now();
  if (now - lastHeard > QUIET_MS) {
    mark.dataset.telling = "";
    clearTimeout(telling);
    telling = window.setTimeout(() => delete mark.dataset.telling, TELL_FOR_MS);
  }
  lastHeard = now;
});

// An agent drives the first window; a moved tab's window is a person's (`spec/desktop/workspace.md`).
const changingPane = (pane: string) => changing.has(workspace.state().tabs.find((tab) => tab.pane === pane)?.id ?? "");
if (isFirstWindow) startAgent(workspace, runs, changingPane);
if (isFirstWindow) startCloudApp(workspace);
else mark.remove();
workspace.on("change", (event) => {
  const request = event as { request?: string; pane?: string } | undefined;
  if (request?.request === "new-window" && request.pane) void moveToWindow(request.pane).catch(fail);
});

// The window was shown before this page loaded; what it was handed is opened as soon as the Workspace can take it.
void workspace.ready.then(takeHanded).then(takePending).catch(fail);

window.addEventListener("pagehide", () => workspace.dispose());
