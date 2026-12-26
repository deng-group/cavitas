import { htmlBoot } from "../state/html-boot";
import { onlyRuntime, type Runtime } from "../state/runtime";
import { useScene } from "../state/store";
import { paneBootstrap } from "../shell/protocol";
import { usePlayback } from "../state/playback";
import type { FramePoses, Pose, Settings } from "../types";
import { SettingsSchema } from "../settings/schema";

/**
 * How the panel tells the session that opened it where things now stand.
 *
 * A guest is placed by a search and then adjusted here, and the adjusted
 * structure is what the next calculation needs. Saving a CIF does not deliver
 * it: the file lands beside the browser, which over an SSH tunnel is not the
 * machine holding the interpreter.
 *
 * The panel therefore reports on every change rather than answering when asked.
 * That ordering is the whole design. A Jupyter kernel cannot pump its own
 * message channel from inside the cell that is blocking on it, so a page that
 * waited to be asked would work in a script and hang in a notebook. Reporting
 * as it goes means the answer has already arrived by the time a later cell
 * wants it.
 *
 * Two routes carry it, and the page uses whichever it has. `postMessage` to
 * whatever window is holding this one covers the notebook, where the widget on
 * the other side relays it into the kernel over the websocket the notebook has
 * already opened. A POST back to the address the page was fetched from covers a
 * served page, where the port the user forwarded to see the scene is the port
 * the answer comes home on. See `cavitas/studio/transport.py`.
 */

/** Bumped when a field's meaning changes; Python refuses a version it predates. */
const PANEL_STATE_VERSION = 2;

/** How long a value has to stop changing before it is worth reporting. */
const SETTLE = 250;

/** How often a served page looks to see whether a fresh report was asked for. */
const POLL = 750;

export interface PanelState {
  /** Which pane of a split page this is; absent on every other page. */
  pane?: number;
  version: number;
  poses: Record<string, Pose>;
  /**
   * Which frame is on screen, in a scene that carries a sequence.
   *
   * The poses beside it are read against this frame and against no other, so
   * the two travel together: a band is thirty-one structures, and a pose
   * without the image it was typed on describes none of them.
   */
  frame: number;
  /**
   * Every frame's own poses, in a scene that carries a sequence.
   *
   * `poses` is the frame on screen alone, which is what a structure taken back
   * means; this is the whole band, for taking back every image a hand moved.
   */
  framePoses: FramePoses;
  title: string;
  fileName: string;
  /** The lattice box the panel holds, including one a hand dragged (`view.box` in Python). */
  window: Settings["window"];
  /** The cut plane the panel holds, a drag by hand included (`view.cut` in Python). */
  cut: Settings["cut"];
}

export function panelState(runtime: Runtime = onlyRuntime()): PanelState {
  const state = useScene.of(runtime).getState();
  const pane = paneBootstrap(runtime);
  return {
    ...(pane ? { pane: pane.index } : {}),
    version: PANEL_STATE_VERSION,
    poses: state.poses,
    frame: usePlayback.of(runtime).getState().index,
    framePoses: state.framePoses,
    title: state.title,
    fileName: state.fileName,
    window: state.settings.window,
    cut: state.settings.cut,
  };
}

/** Where Python answers, relative to the page: `state` where it takes the page's reports, and its folder alone where the page is only looked at. */
function returnUrl(): string | null {
  const value = htmlBoot("__CAVITAS_RETURN__");
  return typeof value === "string" && value ? value : null;
}

function publish(runtime: Runtime = onlyRuntime()): void {
  const state = panelState(runtime);
  if (window.parent && window.parent !== window) {
    // The iframe is sandboxed without `allow-same-origin`, so this page has an
    // opaque origin and cannot name the parent's. The parent checks the source
    // window instead, which is the identity that actually matters.
    window.parent.postMessage({ cavitas: "state", state }, "*");
  }
  const target = returnUrl();
  if (!target || !new URL(target, window.location.href).pathname.endsWith("/state")) return;
  void fetch(target, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(state),
    // A report is a snapshot, and a snapshot that failed to send is replaced by
    // the next one. Nothing here is worth interrupting the panel over.
  }).catch(() => undefined);
}

/** Start reporting. Safe to call once, at start-up, whether or not anyone listens. */
export function installBridge(runtime: Runtime = onlyRuntime()): void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => publish(runtime), SETTLE);
  };

  publish(runtime);
  useScene.of(runtime).subscribe(schedule);
  // The playhead is a store of its own, and it is half of what a pose means
  // here, so a scrub is as much a change to report as a slider moved.
  usePlayback.of(runtime).subscribe(schedule);
  onPull(() => publish(runtime), (message) => applySettings(runtime, message));
}

/** A settings patch Python sent to the page on screen (`View.move_box`). */
export interface SettingsMessage {
  n?: number;
  patch: Record<string, unknown>;
  anchor?: { sites: number[] } | null;
  pane?: number;
}

/**
 * Apply a patch from Python as the panel's own write: the same `patch` a slider
 * makes, so it rebuilds the way a slider does. A patch for another pane of a
 * split page, or one the schema refuses, changes nothing.
 */
export function applySettings(runtime: Runtime, message: SettingsMessage): void {
  const pane = paneBootstrap(runtime);
  if (message.pane !== undefined && message.pane !== (pane?.index ?? 0)) return;
  const parsed = SettingsSchema.partial().safeParse(message.patch);
  if (!parsed.success) return;
  // The parse fills every key the patch left out with its default; only the
  // keys the patch names are applied, or one moved box reset every setting.
  const named = Object.fromEntries(Object.keys(message.patch).map((key) => [key, (parsed.data as Record<string, unknown>)[key]]));
  const store = useScene.of(runtime);
  store.getState().patch(named as Partial<Settings>);
  if (message.anchor !== undefined) {
    store.setState((state) => ({ document: { ...state.document, windowAnchor: message.anchor ?? undefined } }));
  }
}

/**
 * Call `asked` whenever the session asks for a fresh report: a `pull` posted
 * by the notebook's widget, or a served page's pull count moving.
 */
export function onPull(asked: () => void, told: (message: SettingsMessage) => void = () => {}): () => void {
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { cavitas?: string } & SettingsMessage;
    if (data?.cavitas === "pull") asked();
    else if (data?.cavitas === "settings" && data.patch) told(data);
  };
  window.addEventListener("message", onMessage);
  const stop = () => window.removeEventListener("message", onMessage);

  const target = returnUrl();
  if (!target) return stop;
  const pull = new URL("pull", new URL(target, window.location.href));
  let seen = -1;
  let settingsSeen = 0;
  const poll = setInterval(async () => {
    try {
      const answer = await fetch(pull, { cache: "no-store" });
      const { pull: count, settings } = (await answer.json()) as { pull: number; settings?: SettingsMessage };
      if (settings?.n !== undefined && settings.n !== settingsSeen) {
        settingsSeen = settings.n;
        told(settings);
      }
      if (count !== seen) {
        seen = count;
        asked();
      }
    } catch {
      // The server is gone, or was never listening. Reporting on change is the
      // route that matters; this one only exists to answer a direct request.
    }
  }, POLL);
  return () => {
    stop();
    clearInterval(poll);
  };
}
