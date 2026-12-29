import type { LinkMessage } from "../link/protocol";
import { frameIndex, playable, setFrame, togglePlay } from "../state/frame-list";
import { usePlayback } from "../state/playback";
import { useSelection } from "../state/selection";
import { useImmersive } from "../state/immersive";
import { seeking } from "../state/seek";
import { playhead } from "../sync/playhead";
import { followsRail, forgetPaneLink, paneAlone, paneReady, paneView, toPeerPane } from "../sync/split";
import { isShell, type ToPane, type ToShell } from "./protocol";
import { useShell } from "./store";
import { marksTaken, printTimeline, timelineRow, type Marks, type TimelineRow } from "../lib/timeline";
import { windowRuntime } from "../state/runtime";

/** The page's own scene: the split's playhead, or a lone viewer's. */
const runtime = () => windowRuntime();

type Inset = Omit<Extract<ToPane, { kind: "inset" }>, "kind">;

/** The line between two panes, in pixels; its handle is wider than it is. */
export const GUTTER = 1;

/**
 * What the page says to its panes and hears from them.
 *
 * The page owns the playhead and the camera link; each pane reports what it is
 * and what its hand did, and is told the frame to draw and the view to take.
 * A pane put away is told neither while it is away, since a view taken is a
 * picture drawn; it is told where both stand when it is drawn again.
 */

/** How each pane is told something: the pane's own `receive`, once it is up. */
export const paneEndpoints: (((message: ToPane) => void) | undefined)[] = [];

declare global {
  interface Window {
    /** How each pane is told things, where a test can listen in. */
    __cavitasLines?: typeof paneEndpoints;
  }
}


/** Say how pane `index` is to be told things. */
export function connectPane(index: number, receive: (message: ToPane) => void): void {
  paneEndpoints[index] = receive;
}

/** Every pane's index, whether or not it has come up; a closed Workspace tab is no longer one. */
export function paneIndices(): number[] {
  return useShell.getState().panes.flatMap((pane, index) => (pane.gone ? [] : [index]));
}

/** A closed Workspace tab: it is told nothing more, and nothing it was told is kept. */
export function disconnectPane(index: number): void {
  paneEndpoints[index] = undefined;
  insets[index] = undefined;
  settling[index] = undefined;
  forgetPaneLink(index);
}
/** How far the page's own chrome reaches into each pane, as last said. */
const insets: (Inset | undefined)[] = [];

export function toPane(index: number, message: ToPane): void {
  paneEndpoints[index]?.(message);
  if ((message.kind === "view" || message.kind === "inset") && settling[index] && !useShell.getState().revealed) {
    settling[index] = undefined;
    settle();
  }
}

/**
 * The panes stay see-through until every one on screen has drawn the picture
 * the page opens on, and then fade in together.
 *
 * A pane frames its own scene the moment it is built, and only afterwards
 * hears from the page how far the rail reaches into it and which view the
 * link starts from; shown at once, the first pane's structure stood a rail's
 * width aside and a size larger for as long as the others took to load, and
 * then jumped. So the page asks each pane on screen, once it is ready and has
 * been told its inset, to draw what it has been told and say so, and asks
 * again if it is told anything more first. Nobody waits past
 * `REVEAL_LATEST`: a pane that never answers is shown as it stands.
 */
const settling: ("asked" | "settled" | undefined)[] = [];
const REVEAL_LATEST = 4000;

function settle(): void {
  const { shown, panes, revealed } = useShell.getState();
  if (revealed) return;
  const onScreen = shown.flatMap((on, pane) => (on ? [pane] : []));
  if (!onScreen.every((pane) => panes[pane]?.ready && insets[pane])) return;
  for (const pane of onScreen) {
    if (settling[pane]) continue;
    settling[pane] = "asked";
    paneEndpoints[pane]?.({ kind: "settle" });
  }
  if (onScreen.every((pane) => settling[pane] === "settled")) reveal();
}

function reveal(): void {
  if (useShell.getState().revealed) return;
  useShell.setState({ revealed: true });
}

export function startConversation(): void {
  window.__cavitasLines = paneEndpoints;
  if (isShell(runtime())) window.setTimeout(reveal, REVEAL_LATEST);
}

/** Whether pane `index` is on the page: shown, and not behind the one filling it. */
export function drawn(index: number): boolean {
  const { shown, maximized } = useShell.getState();
  return shown[index] && (maximized === null || maximized === index);
}


export function setInset(index: number, inset: Inset): void {
  const said = insets[index];
  if (said && said.edge === inset.edge && said.rail === inset.rail && said.top === inset.top && said.reach === inset.reach && said.corner === inset.corner && said.foot === inset.foot && said.low === inset.low) return;
  insets[index] = inset;
  toPane(index, { kind: "inset", ...inset });
  settle();
}

/** Whether the page's synchronized window is there to carry a pane's panel to. */
let windowLinked = false;

/** Say whether the page's synchronized window is there, to every pane. */
export function setWindowLinked(on: boolean): void {
  if (on === windowLinked) return;
  windowLinked = on;
  paneIndices().forEach((pane) => toPane(pane, { kind: "linked", on }));
}

/** Hand what the same pane in the other copy said to this copy's pane. */
export function toPaneLink(pane: number, message: LinkMessage): void {
  toPane(pane, { kind: "link", message });
}

/** A page key, from the page itself or handed up by a pane. Says whether it was used. */
export function onKey(key: string): boolean {
  switch (key) {
    case "Escape": {
      const shell = useShell.getState();
      if (useImmersive.of(runtime()).getState().active) {
        useImmersive.of(runtime()).getState().toggle();
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
      } else if (shell.maximized !== null) shell.maximize(null);
      else return false;
      return true;
    }
    case "ArrowLeft":
    case "ArrowUp":
      if (playable(runtime())) setFrame(frameIndex(runtime()) - 1, runtime());
      break;
    case "ArrowRight":
    case "ArrowDown":
      if (playable(runtime())) setFrame(frameIndex(runtime()) + 1, runtime());
      break;
    case " ":
      if (playable(runtime())) togglePlay(runtime());
      break;
    case "l":
      if (playable(runtime())) useSelection.of(runtime()).getState().toggle();
      break;
    default:
      return false;
  }
  return true;
}

export function receive(index: number, message: ToShell): void {
  const shell = useShell.getState();
  switch (message.kind) {
    case "ready":
      shell.read(index, { ready: true, count: message.count, background: message.background });
      const inset = insets[index];
      if (inset) toPane(index, { kind: "inset", ...inset });
      if (windowLinked) toPane(index, { kind: "linked", on: true });
      paneReady(index, message.view);
      settle();
      break;
    case "settled":
      if (settling[index] !== "asked") break;
      settling[index] = "settled";
      settle();
      break;
    case "background":
      shell.read(index, { background: message.background });
      break;
    case "view":
      paneView(index, message.view);
      break;
    case "key":
      onKey(message.key);
      break;
    case "seek":
      // A Workspace pane off the rail is moved alone, by its own plot or script.
      if (!followsRail(index)) paneAlone(index, message.at);
      else if (message.phase === "release") playhead.release();
      else {
        if (!seeking(runtime())) playhead.hold();
        playhead.to(message.at);
      }
      break;
    case "step":
      if (!followsRail(index)) paneAlone(index, message.at);
      else playhead.step(message.at);
      break;
    case "play":
      usePlayback.of(runtime()).getState().setPlaying(message.playing);
      break;
    case "maximize":
      shell.maximize(shell.maximized === index ? null : index);
      break;
    case "link":
      toPeerPane(index, message.message);
      break;
    case "sheet":
      shell.read(index, { sheet: message.open });
      break;
    case "drawer":
      shell.read(index, { drawer: message.height });
      break;
    case "timeline":
      startups[index] = message.marks;
      if (!startupSaid && shell.shown.every((on, pane) => !on || startups[pane])) {
        startupSaid = true;
        printTimeline(startupTimeline());
      }
      break;
  }
}

const startups: (Marks | undefined)[] = [];
let startupSaid = false;

/** The page's own startup and each pane's that has said it, in milliseconds from the page's opening. */
export function startupTimeline(): TimelineRow[] {
  const { panes } = useShell.getState();
  return [
    timelineRow(null, "page", marksTaken()),
    ...panes.flatMap((pane, index) => {
      const marks = startups[index];
      return marks ? [timelineRow(index, pane.title, marks)] : [];
    }),
  ];
}

