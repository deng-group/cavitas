import type { LinkMessage } from "../link/protocol";
import { usePlayback } from "../state/playback";
import { clockTime, readMotion, type Motion } from "../shell/clock";
import { drawn, paneIndices, toPane } from "../shell/conversation";
import { CAMERA_CHANNELS, type ToPane } from "../shell/protocol";
import { useShell } from "../shell/store";
import { windowRuntime } from "../state/runtime";

/** The page's own scene: the split's playhead, or a lone viewer's. */
const runtime = () => windowRuntime();

/**
 * A split page's linked state, and the one way it reaches the panes.
 *
 * Two channels: the camera link (a view one pane's hand made, handed to every
 * pane linked to it) and the playhead (a `Motion`, handed to every pane). Each
 * goes the same way: every pane is told in the task that set it, and every
 * pane stands in this document, so each takes it before anything is drawn
 * and all are drawn in the page's next frame (see
 * `spec/split/linked-camera.md` and `spec/split/playhead.md`).
 *
 * The other copy of the page (a notebook's frame or a synchronized window) is
 * a peer: told each motion, and a view once the hand has rested.
 */

/** The last view a hand reported and which pane it turned, which the link hands on. */
let lastView: { pane: number; view: number[] } | null = null;
/** The view each pane put away is owed, handed over when it is drawn again. */
const owedViews: (ToPane | undefined)[] = [];

/**
 * How the playhead moves now, and the motion each pane was last handed. Read from the playhead when first asked, not
 * as this module loads: a large scene's columns may still be arriving then (`document/pieces.ts`).
 */
let held: Motion | null = null;
const motionNow = (): Motion => (held ??= { kind: "still", at: usePlayback.of(runtime()).getState().index });
const handed: (Motion | null)[] = [];
let motionStamp = 0;

/** Hand every pane in `panes` a view the link carries, in this one task. */
function handViews(panes: readonly number[], message: Extract<ToPane, { kind: "view" }>): void {
  for (const pane of panes) toPane(pane, message);
}

/** Hand a view to every pane but `index`: the ones on the page now, the rest when they are drawn again. */
function toOtherPanes(index: number, message: Extract<ToPane, { kind: "view" }>): void {
  const { panes } = useShell.getState();
  const now: number[] = [];
  paneIndices().forEach((other) => {
    if (other === index || !panes[other]?.ready) return;
    if (drawn(other)) now.push(other);
    else owedViews[other] = message;
  });
  handViews(now, message);
}

/** A change to what the link carries takes effect from the pane last turned. */
export function relink(): void {
  const { channels } = useShell.getState();
  if (lastView && channels.length > 0) toOtherPanes(lastView.pane, { kind: "view", view: lastView.view, channels });
}

/** A view a pane's own hand made (a served pane's, or one turning about the point under the pointer). */
export function paneView(index: number, view: number[]): void {
  const { channels, panes } = useShell.getState();
  if (!panes[index]?.ready) return;
  lastView = { pane: index, view };
  if (channels.length > 0) toOtherPanes(index, { kind: "view", view, channels });
  toPeerAtRest(index, view);
}

/** A pane has come up: it is handed the playhead and the link's view, or starts the link from its own. */
export function paneReady(index: number, view: number[]): void {
  const shell = useShell.getState();
  const alone = !onRail(index) ? handed[index] : null;
  handed[index] = null;
  if (alone) paneAlone(index, readMotion(alone, clockTime()).at);
  syncMotion();
  if (lastView && shell.channels.length > 0) {
    handViews([index], { kind: "view", view: lastView.view, channels: shell.channels });
  } else if (shell.shown[index]) {
    // The link starts from a pane somebody can see. A pane put away may
    // hold a structure standing somewhere else entirely, and the panes on
    // screen would take its framing.
    lastView = { pane: index, view };
    if (shell.channels.length > 0) toOtherPanes(index, { kind: "view", view, channels: shell.channels });
  }
}

/** Where the page's playhead stands now, between two frames as often as on one. */
export function playheadAt(time = clockTime()): number {
  return readMotion(motionNow(), time).at;
}

/** Where a motion comes to rest, when it does of its own accord. */
function restingOf(moving: Motion): Motion | null {
  if (moving.kind === "still") return moving;
  if (moving.kind === "ease") return { kind: "still", at: moving.to };
  return null;
}

/**
 * Which panes the page's playhead moves. Every pane of a `Split`; on a Workspace with its playhead link off, only
 * the focused group's (`spec/desktop/workspace.md`). A pane off the rail holds the frame it stands on, and is
 * moved alone, by its own handle or its own plot (`paneAlone`).
 */
let onRail: (pane: number) => boolean = () => true;

export function followsRail(pane: number): boolean {
  return onRail(pane);
}

/** Say which panes the page's playhead moves; null for every pane. Each pane leaving the rail stays where it is. */
export function setRail(next: ((pane: number) => boolean) | null): void {
  const time = clockTime();
  const before = onRail;
  onRail = next ?? (() => true);
  paneIndices().forEach((pane) => {
    if (!before(pane) || onRail(pane)) return;
    // A pane can leave the rail before its independent mount has connected. Keep the rail's pose even then.
    const motion = handed[pane] ?? motionNow();
    // Held where it is now: a playing clock handed on would keep it playing on a clock it no longer follows.
    const at = readMotion(motion, time).at;
    paneAlone(pane, at);
  });
  syncMotion();
}

/** Where pane `pane` stands now, on the page's rail. */
export function paneStands(pane: number, time = clockTime()): number {
  const motion = handed[pane];
  return motion ? readMotion(motion, time).at : playheadAt(time);
}

/** Stand pane `pane` alone at `at` of the page's rail: a pane off the rail, moved by its own handle. */
export function paneAlone(pane: number, at: number): void {
  const motion: Motion = { kind: "still", at };
  handed[pane] = motion;
  toPane(pane, { kind: "motion", motion, stamp: (motionStamp += 1) });
}

/**
 * Tell every pane on the rail again where it stands: a Workspace has moved some pane's frames on the rail (the
 * distribution, or the rail's length, changed), and a pane only reads its frames' places when it is told.
 */
export function resync(): void {
  paneIndices().forEach((pane) => {
    if (onRail(pane)) handed[pane] = null;
  });
  syncMotion();
}

/** A closed Workspace tab: nothing more is owed to it or handed to it. */
export function forgetPaneLink(pane: number): void {
  handed[pane] = null;
  owedViews[pane] = undefined;
  if (lastView?.pane === pane) lastView = { ...lastView, pane: -1 };
}

/**
 * Hand the motion to every pane on screen, and to every other only where it
 * comes to rest; and hand a pane drawn again the view it was owed.
 *
 * A pane put away, or behind the one filling the page, draws nothing while the
 * playhead moves; it is told where the playhead settles, so it is there when
 * it is drawn again. Every pane is told in the one task, and each plays the
 * motion itself on the page's animation frames.
 */
export function syncMotion(): void {
  const { panes } = useShell.getState();
  const time = clockTime();
  const motion = motionNow();
  const resting = restingOf(motion);
  const owed: number[] = [];
  const told: { pane: number; wanted: Motion; stamp: number }[] = [];
  paneIndices().forEach((pane) => {
    if (!panes[pane]?.ready) return;
    if (owedViews[pane] && drawn(pane)) owed.push(pane);
    const kept = handed[pane]?.kind === "still" ? handed[pane] : null;
    // A Workspace pane off the rail keeps the frame it stands on until its own handle moves it (`paneAlone`).
    const alone = !onRail(pane);
    if (alone && handed[pane]) return;
    const wanted: Motion = alone
      ? { kind: "still" as const, at: playheadAt(time) }
      : drawn(pane) ? motion : (resting ?? kept ?? { kind: "still", at: playheadAt(time) });
    if (handed[pane] === wanted) return;
    handed[pane] = wanted;
    const stamp = (motionStamp += 1);
    told.push({ pane, wanted, stamp });
  });
  for (const pane of owed) {
    const view = owedViews[pane] as Extract<ToPane, { kind: "view" }>;
    owedViews[pane] = undefined;
    handViews([pane], view);
  }
  placeWatchers(time);
  for (const { pane, wanted, stamp } of told) toPane(pane, { kind: "motion", motion: wanted, stamp });
}

/**
 * What else is drawn on the page at the playhead (a notebook pane's plot
 * marker, drawn by the page): told where it stands whenever the motion is
 * set, and at every frame the page draws, at that frame's time.
 */
const watchers = new Set<(position: number) => void>();

export function watchPlayhead(watcher: (position: number) => void): () => void {
  watchers.add(watcher);
  watcher(playheadAt());
  return () => {
    watchers.delete(watcher);
  };
}

export function placeWatchers(time: number): void {
  if (!watchers.size) return;
  const position = playheadAt(time);
  for (const watcher of watchers) watcher(position);
}

export function setMotion(next: Motion): void {
  held = next;
  syncMotion();
  peer?.motion(next);
}

export function currentMotion(): Motion {
  return motionNow();
}

/**
 * Whoever keeps another copy of this page alike: told each motion set here and
 * each view a hand made in a pane. See `shell/window-link.ts`.
 */
interface Peer {
  motion(motion: Motion): void;
  view(pane: number, view: number[]): void;
  pane(pane: number, message: LinkMessage): void;
}

let peer: Peer | null = null;

export function holdPeer(next: Peer | null): void {
  peer = next;
}

/** Hand what a pane says of its own panel to the same pane of the other copy. */
export function toPeerPane(pane: number, message: LinkMessage): void {
  peer?.pane(pane, message);
}

/**
 * How long a hand has to rest before the page's other copy hears where it
 * stopped.
 *
 * The panes on this page follow a hand in the same paint. The other copy is a
 * notebook's frame or a window, usually across a kernel, drawing every one of
 * its panes on the same card as this page; told on every frame, it drew as
 * often as the hand moved and took that card from the pane under the hand.
 */
const PEER_REST = 150;
let unsaid = 0;

function toPeerAtRest(pane: number, view: number[]): void {
  window.clearTimeout(unsaid);
  unsaid = window.setTimeout(() => {
    unsaid = 0;
    peer?.view(pane, view);
  }, PEER_REST);
}

/**
 * A view a hand made in pane `pane` of the other copy: that pane takes all of
 * it, and the link hands it on here as it would a hand made here.
 */
export function takeView(pane: number, view: number[]): void {
  const { channels, panes } = useShell.getState();
  if (!panes[pane]?.ready) return;
  window.clearTimeout(unsaid);
  unsaid = 0;
  lastView = { pane, view };
  handViews([pane], { kind: "view", view, channels: [...CAMERA_CHANNELS] });
  if (channels.length > 0) toOtherPanes(pane, { kind: "view", view, channels });
}
