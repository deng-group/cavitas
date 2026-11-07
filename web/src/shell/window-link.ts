import { htmlBoot } from "../state/html-boot";
import { usePlayback } from "../state/playback";
import type { LinkChannel } from "../link/channel";
import { httpChannel } from "../link/http-channel";
import { openWith, type Opener } from "../link/open";
import { linkBootstrap, splitOpening, type LinkBootstrap, type LinkMessage, type SplitOpening, type SplitReading } from "../link/protocol";
import { notePeerGone, notePeerHeard } from "../link/status";
import { windowChannel } from "../link/window-channel";
import { clockTime, readMotion, type Motion } from "./clock";
import { setWindowLinked, toPaneLink } from "./conversation";
import { currentMotion, holdPeer, setMotion, takeView } from "../sync/split";
import { panesPage } from "./protocol";
import { useShell } from "./store";
import { windowRuntime } from "../state/runtime";
import { viewerState } from "../link/sync";
import { madePaneScenes } from "./PaneRoot";

/** The page's own scene: the split's playhead, or a lone viewer's. */
const runtime = () => windowRuntime();

/**
 * A split page's synchronized window: the same page, kept alike with this one.
 *
 * The shell is the peer, because what the two copies share is what the shell
 * owns: which panes are drawn and how they are arranged, what the cameras
 * link, the playhead, and each pane's camera. A pane's panel stays its own, as
 * it does in a viewer beside a notebook cell. It travels over the transports a
 * viewer's own window uses, so a notebook that can open one window for a scene
 * can open one for a page.
 *
 * The playhead crosses as a motion, a function of time on the clock every
 * document on the machine shares, so the two copies draw the same frame at the
 * same moment however long a message takes between them.
 */

let channel: LinkChannel | null = null;
/** Writing what the other copy said, which is not news to tell it back. */
let applying = false;
/** A window says nothing until the page it copies has told it where things stand. */
let awaitingSource = false;

function reading(): SplitReading {
  const { shown, grid, layout, channels } = useShell.getState();
  return { shown, grid, layout, channels };
}

function send(message: LinkMessage): void {
  if (applying || awaitingSource || !channel?.alive()) return;
  channel.send(message);
}

function publishAll(): void {
  if (!channel?.alive()) return;
  channel.send({ kind: "page", page: reading() });
  channel.send({ kind: "motion", motion: currentMotion() });
}

function attach(next: LinkChannel | null): void {
  if (channel && channel !== next) channel.close();
  channel = next;
  if (next) publishAll();
  setWindowLinked(next !== null);
}

function applyPage(page: SplitReading): void {
  useShell.setState((state) => ({
    shown: page.shown,
    grid: page.grid,
    layout: page.layout,
    channels: page.channels,
    maximized: state.maximized !== null && !page.shown[state.maximized] ? null : state.maximized,
  }));
}

/** Take the other copy's playhead: the store for the list and the rail, and the motion for the panes. */
function applyMotion(motion: Motion): void {
  const place = readMotion(motion, clockTime());
  if (motion.kind === "play") {
    const { fps, mode } = motion.clock;
    setMotion(motion);
    usePlayback.of(runtime()).setState({ fps, mode, index: place.play!.index, direction: place.play!.direction, playing: place.play!.playing, seeking: false });
    return;
  }
  // The store first: a frame that changes there is a step by hand to this
  // page, and the walk it starts is replaced by the one that arrived.
  usePlayback.of(runtime()).setState({ playing: false, seeking: false, index: Math.round(motion.kind === "ease" ? motion.to : motion.at) });
  setMotion(motion);
}

function receive(message: LinkMessage): void {
  if (message.kind === "closing") {
    notePeerGone();
    // A popup is the peer; a served window is one reload away from returning.
    if (channel?.kind === "window") attach(null);
    else setWindowLinked(false);
    return;
  }
  notePeerHeard();
  if (message.kind === "ready") {
    publishAll();
    return;
  }
  if (message.kind !== "page" && message.kind !== "motion" && message.kind !== "view" && message.kind !== "pane") return;
  if (awaitingSource) {
    awaitingSource = false;
    // Only now is there a page on the other side for a pane's panel to follow.
    setWindowLinked(true);
  } else if (channel?.alive()) {
    setWindowLinked(true);
  }
  if (message.kind === "pane") {
    toPaneLink(message.pane, message.message);
    return;
  }
  applying = true;
  try {
    if (message.kind === "page") applyPage(message.page);
    else if (message.kind === "motion") applyMotion(message.motion);
    else takeView(message.pane, message.view);
  } finally {
    applying = false;
  }
}

/** A copy of this page for a popup, opening where this one stands. */
function popupPage(bootstrap: LinkBootstrap): string {
  const html = document.documentElement.cloneNode(true) as HTMLElement;
  for (const script of html.querySelectorAll('script:not([type="module"])')) script.remove();
  html.querySelector("#cavitas-root")?.replaceChildren();
  const opened: LinkBootstrap = { ...bootstrap, state: opening() };
  // Nothing about the widget travels: a popup has no kernel behind it, and a
  // pane that inherited the widget's name would ask a parent that is not there.
  const globals: Record<string, unknown> = {
    __CAVITAS_PANES__: panesPage(runtime()),
    __CAVITAS_STATE__: htmlBoot<unknown>("__CAVITAS_STATE__"),
    __CAVITAS_LINKED__: opened,
  };
  const script = document.createElement("script");
  script.textContent = Object.entries(globals)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `window.${name}=${JSON.stringify(value).replaceAll("<", "\\u003c")};`)
    .join("");
  html.querySelector('script[type="module"]')?.before(script);
  const title = html.querySelector("title");
  if (title) title.textContent = `${useShell.getState().panes.map((pane) => pane.title).join(" | ")} — linked view`;
  return `<!doctype html>\n${html.outerHTML}`;
}

function opening(): SplitOpening {
  const panes = useShell.getState().panes.map((_, index) => {
    const scene = madePaneScenes()[index];
    if (!scene) return null;
    const { camera: _camera, ...panel } = viewerState(scene);
    return panel;
  });
  return { split: { page: reading(), motion: currentMotion(), panes } };
}

const splitOpener: Opener = {
  get runtime() { return runtime(); },
  page: popupPage,
  reading: opening,
  current: () => channel,
  attach,
  publishAll,
  receive,
};

/** Open this page in a window kept alike with it, or raise the one already open. */
export function openSplitWindow(): void {
  openWith(splitOpener);
}

/**
 * Start keeping the other copy alike, either side. Safe to call once, before
 * the shell is drawn, so a window opens on the arrangement it was sent.
 */
export function installWindowLink(): void {
  const bootstrap = linkBootstrap();
  const opened = splitOpening();
  if (opened) {
    applyPage(opened.page);
    setMotion(opened.motion);
  }
  if (bootstrap) {
    channel = bootstrap.base
      ? httpChannel(bootstrap.base, bootstrap.session, "linked", receive)
      : window.opener
        ? windowChannel(window.opener as Window, bootstrap.session, receive)
        : null;
    awaitingSource = channel !== null;
  }

  useShell.subscribe((state, previous) => {
    if (
      state.shown === previous.shown &&
      state.grid === previous.grid &&
      state.layout === previous.layout &&
      state.channels === previous.channels
    )
      return;
    send({ kind: "page", page: reading() });
  });
  holdPeer({
    motion: (motion) => send({ kind: "motion", motion }),
    view: (pane, view) => send({ kind: "view", pane, view }),
    pane: (pane, message) => send({ kind: "pane", pane, message }),
  });

  window.addEventListener("pagehide", () => {
    if (!channel?.alive()) return;
    channel.close();
  });
  channel?.send({ kind: "ready" });
}
