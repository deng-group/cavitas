import { createStore } from "zustand/vanilla";
import { useCamera } from "../state/camera";
import { frameCount, frameIndex, frameLabel, framesInScene, setFrame } from "../state/frame-list";
import { usePlayback } from "../state/playback";
import { useSelection } from "../state/selection";
import { useScene } from "../state/store";
import { onDispose, onlyRuntime, paneSlot, paneStore, rootElement, useRuntime, type Runtime } from "../state/runtime";
import type { LinkChannel } from "../link/channel";
import type { LinkMessage } from "../link/protocol";
import { motionWanted } from "../viewer/blend";
import { currentPlayback, drawResting, holdResting, type Resting } from "../viewer/playback";
import { currentViewerHandle, subscribeViewerHandle } from "../viewer/handle";
import { narrowness } from "../viewer/frame";
import { canvasBox } from "../viewer/pivot";
import { fromRelative, relativeTo, standing, travelling, type Band, type Framing } from "../viewer/gl/camera-math";
import type { ViewerHandle } from "../viewer/handle";
import { feedClock } from "./follow";
import { whenComplete } from "../lib/timeline";
import { clockTime, readMotion, type Motion } from "./clock";
import { publishPlayhead } from "../state/playhead";
import { handPlayhead } from "../sync/playhead";
import { connectPane, receive as tellShell } from "./conversation";
import { paneAt, paneBootstrap, paneSpread, placeOnPlayhead, type CameraChannel, type ToPane, type ToShell } from "./protocol";
import type { PaneInset } from "./chrome";
import { useDrawer } from "../state/drawer";
import { placeDrawer } from "../viewer/cover";
import { DRAWER_SCENE_LEAST, drawerHeight, fitOf } from "../viewer/cover-rule";

/**
 * One pane of a split page: a whole viewer's scene, stepped and turned from
 * outside, in the page's own document.
 *
 * The shell owns the playhead, so this pane's own clock never runs. The page
 * hands over how its playhead moves — playing, walking a step, or standing
 * under a hand — and this pane reads where that stands on each animation
 * frame, and draws what stands there: one of its frames, part of the way
 * between two, or its last, held. The shell also carries the camera link, so
 * a turn made here by hand is reported and a turn made elsewhere is applied,
 * one channel at a time. What the two say to each other is `shell/protocol.ts`,
 * said by calling each other.
 */

interface PaneState {
  /** Whether the page's index is past this pane's last frame, which it then holds. */
  held: boolean;
  /** Held past the last frame of a run shorter than the rail, under Leading: its badge says "Ended". */
  ended: boolean;
  /**
   * The two of this pane's frames the picture is drawn between, across a gap
   * where the page has frames this pane has none of, and whether the way is
   * drawn or only held; none on one of its own frames or outside a gap.
   */
  between: { from: number; to: number; drawn: boolean } | null;
}

export const usePane = paneStore(() => createStore<PaneState>(() => ({ held: false, ended: false, between: null })));

/** Views that differ by less than this in every number are the same view. */
const SAME_VIEW = 1e-6;

/** The stylesheet's `--panel-inset`: the open card's distance from the pane's edges. */
const PANEL_INSET = 12;

function sameView(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => Math.abs(value - b[index]) < SAME_VIEW);
}

/** What this pane's view is read against when it travels; see `gl/camera-math.ts`. */
function bandOf(canvas: HTMLCanvasElement): Band {
  return { height: canvasBox(canvas).height, narrowness: narrowness(canvas), shift: 0 };
}

/**
 * This pane's opening framing as a travelling view stands, turned as `view` is: what a linked view's offset and zoom
 * are measured against, so each pane keeps its own structure framed and linked panes move at one pace on screen
 * (`spec/split/linked-camera.md`). Null before the pane has framed its scene.
 */
function framingOf(handle: ViewerHandle, band: Band, view: readonly number[]): Framing | null {
  // Read from the framing itself, never from the camera the panel was last told (`camera()`): that report comes a
  // frame after the view moves, and a turn about a pivot moves the view's centre every step, so a framing built from
  // the two drifted step to step and a large linked scene flickered as it turned (user, 2026-11-05: "the scaled
  // rotation, flickers (when the 2 structure have alrge size)").
  const opening = handle.home();
  if (!opening) return null;
  const cameraZ = handle.viewer.CAMERA_Z;
  // Read as the band it was framed on, turned as it was then: a pane that framed at another shape (a lone tab with the
  // rail that became the third column of a split) still measures against its own structure centred and fitted, so
  // linked panes of one structure draw it at one size and centred (user, 2026-11-09: "as u can see they are not equal
  // size right now"). A home made with no canvas is read against this band, as before.
  const known = opening.shift !== undefined && opening.height !== undefined && opening.narrowness !== undefined;
  const framed: Band = known ? { shift: opening.shift!, height: opening.height!, narrowness: opening.narrowness! } : band;
  const turned = known ? opening.view.slice(4, 8) : view.slice(4, 8);
  const home = [opening.view[0], opening.view[1], opening.view[2], cameraZ - opening.depth, ...turned];
  const placed = travelling(home, framed);
  return { t: [placed[0], placed[1], placed[2]], depth: Math.max(1e-9, cameraZ - placed[3]) };
}

/** What a page of a link group says in place of a split's shell (`link/group-member.ts`). */
const groupSays = new WeakMap<Runtime, (message: ToShell) => void>();

/** Everything one pane keeps between the page's messages. */
function paneSession(runtime: Runtime) {
  const boot = paneBootstrap(runtime);
  const index = boot?.index ?? -1;
  // A page of a link group is a pane whose shell is the group: it has no page chrome over it and keeps its own list.
  const grouped = groupSays.get(runtime);
  // Read each time: a Workspace moves a pane's frames when the distribution or the rail changes.
  const placing = () => paneAt(runtime);
  const toShell = (message: ToShell) => (grouped ? grouped(message) : tellShell(index, message));
  const root = () => rootElement(runtime);
  const pane = usePane.of(runtime);

  let appliedView: number[] | null = null;
  /** Whether this pane has said it is ready; before that its view is not yet framed, and is not said. */
  let announced = false;
  /**
   * This pane's view as it travels. The picture is drawn from it again whenever
   * the pane's shape or free band changes, which is no hand on the camera, so
   * the link hears nothing of it.
   */
  let held: number[] | null = null;
  /** How far the page's chrome reaches into this pane, as the page last said; see `shell/chrome.ts`. */
  let reached: PaneInset = { edge: 0, rail: 0, top: 0, reach: 0, corner: false, foot: 0, low: false };
  let saidSheet = false;
  let saidDrawer = 0;
  let motion: Motion | null = null;
  let motionFrame = 0;
  let linkReceiver: ((message: LinkMessage) => void) | null = null;
  let windowOpen = false;

  /**
   * A view as it travels between panes, from this pane's own: centred on the
   * canvas rather than on the free band, and zoomed by the pane's shorter side
   * rather than by the canvas's height, so a pane of another shape draws the
   * same framing into its own; see `gl/camera-math.ts`.
   */
  const canonical = (view: number[]) => {
    const handle = currentViewerHandle(runtime);
    if (!handle) return view;
    const band = bandOf(handle.viewer.getCanvas());
    const moved = travelling(view, band);
    const framing = framingOf(handle, band, view);
    return framing ? relativeTo(moved, framing, handle.viewer.CAMERA_Z) : moved;
  };
  /** A travelling view, set down into this pane's own free band and shape, and against its own opening framing. */
  const local = (view: number[]) => {
    const handle = currentViewerHandle(runtime);
    if (!handle) return view;
    const band = bandOf(handle.viewer.getCanvas());
    const framing = framingOf(handle, band, view);
    return standing(framing ? fromRelative(view, framing, handle.viewer.CAMERA_Z) : view, band);
  };

  /**
   * Stand on `view`, a travelling one, for the next draw. Not drawn here: a
   * hand's turn is said while its event is handled, before this animation
   * frame draws anything, so the draw this pane makes anyway shows it in the
   * same paint as the hand's own pane.
   */
  function take(view: number[]): void {
    const handle = currentViewerHandle(runtime);
    if (!handle) return;
    held = view;
    appliedView = local(view);
    handle.viewer.setView(appliedView);
  }

  /** Take the link's view on the channels it carries. */
  function applyView(view: number[], channels: readonly CameraChannel[]): void {
    const handle = currentViewerHandle(runtime);
    if (!handle || view.length < 8) return;
    const next = (held ?? canonical(handle.viewer.getView().slice())).slice();
    if (channels.includes("pan")) next.splice(0, 3, view[0], view[1], view[2]);
    if (channels.includes("zoom")) next[3] = view[3];
    if (channels.includes("rotation")) next.splice(4, 4, view[4], view[5], view[6], view[7]);
    take(next);
  }

  /** Say a view the hand made here, as it travels, as it is written. */
  function reportView(view: number[]): void {
    if (!announced) return;
    if (appliedView && sameView(view, appliedView)) return;
    appliedView = null;
    held = canonical(view.slice());
    toShell({ kind: "view", view: held });
  }

  /**
   * The page's own chrome reaches `edge` pixels in, and its row `top` pixels down
   * and `reach` pixels across; keep the corner chrome clear of the rail, which the scene ignores,
   * and the panel below the row only where the row reaches over it. The list is
   * an overlay like the panel: opening it moves the chrome aside, not the scene.
   */
  function inset(next: PaneInset): void {
    reached = next;
    root().style.setProperty("--shell-edge", `${next.edge}px`);
    root().style.setProperty("--shell-rail", `${next.rail}px`);
    measureRoom();
    if (held) take(held);
  }

  /**
   * Where a floating card would not fit the free band, the panel opens as a drawer along the pane's foot or as the whole band
   * (`fitOf` in `viewer/cover-rule.ts`), as a lone viewer's does. A drawer takes the rail's column too where the pane stands on
   * the page's foot, since the page ends its rail above it, and what stands at the pane's foot, the triad and the caption, stands
   * above whichever drawer covers the foot, the pane's or the page's list (`--pane-foot`). The free band is the pane less the page's rail, which a media query cannot subtract. The page is told
   * while the panel stands open as the band, so it puts away the row it draws
   * over it. Where the row reaches over the panel, the panel starts below it,
   * and where it reaches the pane's own corner buttons, they go below it too.
   */
  function measureRoom(): void {
    const element = root();
    const width = element.clientWidth;
    const { edge, top, reach, corner } = reached;
    const { panelOpen, panelWidth } = useScene.of(runtime).getState().settings;
    const height = element.clientHeight;
    const fit = fitOf(width - edge, height, panelWidth);
    const cover = fit === "whole";
    const drawer = useDrawer.of(runtime).getState();
    if (drawer.on !== (fit === "drawer")) drawer.setOn(fit === "drawer");
    if (drawer.foot !== reached.foot) drawer.setFoot(reached.foot);
    placeDrawer(runtime);
    const { held, share } = useDrawer.of(runtime).getState();
    const standing = fit === "drawer" && panelOpen && useScene.of(runtime).getState().settings.showChrome ? held ?? drawerHeight(height, share) : 0;
    const foot = Math.max(standing, reached.foot);
    element.style.setProperty("--drawer-left", `${reached.low && edge === reached.rail ? 0 : edge}px`);
    element.style.setProperty("--pane-foot", `${foot}px`);
    element.toggleAttribute("data-foot", foot > 0);
    element.toggleAttribute("data-foot-tall", foot > 0 && height - foot < DRAWER_SCENE_LEAST);
    if (standing !== saidDrawer) {
      saidDrawer = standing;
      toShell({ kind: "drawer", height: standing });
    }
    element.toggleAttribute("data-cover", cover);
    const drop = cover ? top : Math.max(0, top - PANEL_INSET);
    const overPanel = top > 0 && (cover ? reach > edge : reach > width - PANEL_INSET - panelWidth);
    element.style.setProperty("--pane-panel-drop", `${overPanel ? drop : 0}px`);
    element.style.setProperty("--pane-corner-drop", `${corner ? drop : 0}px`);
    const sheet = cover && panelOpen;
    if (sheet !== saidSheet) {
      saidSheet = sheet;
      toShell({ kind: "sheet", open: sheet });
    }
  }

  /**
   * Draw frame `frame` at rest, or the in-between held from it. Drawn whether
   * or not the frame changed: a walk that ends on the frame it was walking from
   * leaves the store where it was, so nothing else would paint over it.
   */
  function rest(frame: number, fill: Resting | null): void {
    holdResting(fill, runtime);
    const playback = currentPlayback(runtime);
    if (playback) drawResting(playback, fill?.from ?? frame, runtime);
  }

  /** Whether this pane draws the way between two frames at all, or cuts. */
  const glides = () => useScene.of(runtime).getState().settings.transition === "morph" && motionWanted();

  /**
   * Say which of this pane's frames the picture stands between, when the page
   * holds frames this pane has none of: only a gap, said again only when the
   * pair changes, which is once per gap.
   */
  function sayBetween(x: number, count: number): void {
    const at = placing();
    const place = placeOnPlayhead(at, count, x);
    const gap = "from" in place && at !== undefined && at[place.to] - at[place.from] > 1;
    const between = gap ? { from: place.from, to: place.to, drawn: glides() } : null;
    const said = pane.getState().between;
    if (said?.from === between?.from && said?.to === between?.to && said?.drawn === between?.drawn) return;
    pane.setState({ between });
  }

  /** Follow the page's playhead, and say where on this pane's own frames it stands. */
  function follow(frameAt: number, next: number | null, phase: number, playing: boolean): number {
    const count = frameCount(runtime);
    // Where the page's clock is between its index and the next, in the page's
    // frames; a wrap back to the first is a cut, not a step.
    const x = playing && next !== null && next > frameAt ? frameAt + phase * (next - frameAt) : frameAt;
    const place = placeOnPlayhead(placing(), count, x);
    const frame = "frame" in place ? place.frame : place.from;
    const own = "frame" in place ? place.frame : place.from + place.phase * (place.to - place.from);
    const holding = "frame" in place && place.held;
    // A run shorter than the rail, past its end under Leading; spread over the rail it never ends.
    const ended = holding && count > 1 && !paneSpread(runtime);
    if (pane.getState().held !== holding || pane.getState().ended !== ended) pane.setState({ held: holding, ended });
    if (count < 2) return own;
    sayBetween(x, count);
    const playback = usePlayback.of(runtime);
    const state = playback.getState();
    if (!playing) {
      if (state.playing) playback.setState({ playing: false, seeking: false });
      const fill = "from" in place ? place : null;
      holdResting(fill, runtime);
      if (frameIndex(runtime) !== frame) setFrame(frame, runtime);
      rest(frame, fill);
      return own;
    }
    holdResting(null, runtime);
    if (!framesInScene(runtime)) {
      if (!state.playing) playback.setState({ playing: true, seeking: false });
      if (frameIndex(runtime) !== frame) setFrame(frame, runtime);
      return own;
    }
    if (!state.playing || state.index !== frame) playback.setState({ playing: true, seeking: false, index: frame });
    feedClock("from" in place ? place.phase : 0, "from" in place ? place.to : null, runtime);
    return own;
  }

  /** The time of the animation frame now being made, on the clock every pane of the page shares. */
  const frameTime = (own = document.timeline?.currentTime) => clockTime(typeof own === "number" ? own : performance.now());

  /** Draw where the page's motion stands at `time`, and again next frame until it settles. */
  function run(time: number): void {
    motionFrame = 0;
    if (!motion) return;
    const place = readMotion(motion, time);
    const followed = place.play
      ? follow(place.play.index, place.play.next, place.play.phase, place.play.playing)
      : follow(glides() ? place.at : Math.round(place.at), null, 0, false);
    publishPlayhead(followed, runtime);
    if (!place.settled) motionFrame = window.requestAnimationFrame((own) => run(frameTime(own)));
  }

  function receive(message: ToPane): void {
    switch (message.kind) {
      case "motion":
        motion = message.motion;
        window.cancelAnimationFrame(motionFrame);
        // Drawn at once rather than on the next frame, so a hand on the page's
        // rail is under the hand in the same paint, at the time of the frame
        // this paint belongs to.
        run(frameTime());
        break;
      case "view":
        applyView(message.view, message.channels);
        break;
      case "inset":
        inset(message);
        break;
      case "link":
        linkReceiver?.(message.message);
        break;
      case "linked":
        windowOpen = message.on;
        // A window's pane asks the page it copies for where its panel stands, and
        // says nothing until it has heard; see `link/sync.ts`.
        if (message.on && boot?.linked) toShell({ kind: "link", message: { kind: "ready" } });
        break;
      case "settle":
        void (currentViewerHandle(runtime)?.viewer.compiled() ?? Promise.resolve()).then(() =>
          window.requestAnimationFrame(() => {
            currentViewerHandle(runtime)?.viewer.draw();
            toShell({ kind: "settled" });
          }),
        );
        break;
    }
  }

  /** Where `position` of this pane's own frames stands on the page's playhead. */
  function onPage(position: number): number {
    const count = frameCount(runtime);
    const from = Math.max(0, Math.min(count - 1, Math.floor(position)));
    const to = Math.min(count - 1, from + 1);
    const at = placing();
    const stand = (frame: number) => (at && at.length === count ? at[frame] : frame);
    return stand(from) + (position - from) * (stand(to) - stand(from));
  }

  /**
   * This pane's half of the page's synchronized window, as a link channel: the
   * page carries it to the same pane in the other copy, so the panel's own link
   * (`link/sync.ts`) keeps each pane's panel alike. The camera is not carried
   * here: a pane's view travels through the page already.
   */
  function linkChannel(heard: (message: LinkMessage) => void): LinkChannel {
    linkReceiver = heard;
    return {
      kind: "window",
      session: "pane",
      send: (message) => {
        if (windowOpen && message.kind !== "camera") toShell({ kind: "link", message });
      },
      alive: () => windowOpen,
      focus: () => false,
      close: () => {},
    };
  }

  /** Start this pane's half of the split. */
  function install(): void {
    // The list, the rail and the clock are the page's; this pane draws none of
    // them and starts none of them.
    if (!grouped) useSelection.of(runtime).getState().setOpen(false);
    usePlayback.of(runtime).setState({ playing: false });
    // A pane owns no playhead: whatever would move it here (a hand on the plot,
    // a script) is handed to the page, which moves every pane with it.
    let last = 0;
    handPlayhead(runtime, {
      hold: () => {},
      to: (position) => {
        last = position;
        toShell({ kind: "seek", at: onPage(position), phase: "move" });
      },
      release: () => toShell({ kind: "seek", at: onPage(last), phase: "release" }),
      step: (frame) => toShell({ kind: "step", at: onPage(frame) }),
      play: (playing) => toShell({ kind: "play", playing }),
    });
    if (!grouped) connectPane(index, receive);

    const announce = () => {
      const handle = currentViewerHandle(runtime);
      if (announced || !handle || !useCamera.of(runtime).getState().ready) return;
      announced = true;
      held = canonical(handle.viewer.getView().slice());
      toShell({ kind: "ready", count: frameCount(runtime), background: useScene.of(runtime).getState().settings.background, view: held });
      // The canvas takes its new size a frame after the pane does, and only then
      // do its band and its shape read true.
      const observer = new ResizeObserver(() => {
        if (held) take(held);
      });
      observer.observe(handle.viewer.getCanvas());
      onDispose(runtime, () => observer.disconnect());
    };
    onDispose(runtime, useCamera.of(runtime).subscribe(announce));
    announce();
    onDispose(runtime, whenComplete((marks) => toShell({ kind: "timeline", marks })));

    onDispose(runtime, useScene.of(runtime).subscribe((state, previous) => {
      if (announced && state.settings.background !== previous.settings.background) {
        toShell({ kind: "background", background: state.settings.background });
      }
      if (!grouped && (state.settings.panelOpen !== previous.settings.panelOpen || state.settings.panelWidth !== previous.settings.panelWidth || state.settings.showChrome !== previous.settings.showChrome)) measureRoom();
    }));
    if (!grouped) onDispose(runtime, useDrawer.of(runtime).subscribe((state, previous) => {
      if (state.held !== previous.held || state.share !== previous.share) measureRoom();
    }));

    let heard: (() => void) | null = null;
    onDispose(runtime, subscribeViewerHandle((handle) => {
      heard?.();
      heard = handle ? handle.viewer.whenViewSet(reportView) : null;
    }, runtime));
    onDispose(runtime, () => heard?.());

    if (grouped) return;
    const observer = new ResizeObserver(measureRoom);
    observer.observe(root());
    onDispose(runtime, () => observer.disconnect());
    measureRoom();
  }

  return { install, receive, onPage, linkChannel, hasGaps: () => {
    const at = placing();
    return at !== undefined && at.some((stand, frame) => frame > 0 && stand - at[frame - 1] > 1);
  } };
}

const sessions = paneSlot(paneSession);

/** Start a pane's half of its split, if the scene is a pane of one. */
export function installPane(runtime: Runtime = onlyRuntime()): void {
  if (paneBootstrap(runtime)) sessions(runtime).install();
}

/** Start a page of a link group as a pane whose shell is the group, and say how it is told things. */
export function installGroupPane(runtime: Runtime, say: (message: ToShell) => void): (message: ToPane) => void {
  groupSays.set(runtime, say);
  const session = sessions(runtime);
  session.install();
  return session.receive;
}

/** Where `position` of a pane's own frames stands on the page's playhead. */
export function onPage(position: number, runtime: Runtime = onlyRuntime()): number {
  return paneBootstrap(runtime) ? sessions(runtime).onPage(position) : position;
}

/** A pane's half of the page's synchronized window, as a link channel. */
export function paneLinkChannel(receive: (message: LinkMessage) => void, runtime: Runtime = onlyRuntime()): LinkChannel {
  return sessions(runtime).linkChannel(receive);
}

/** Whether a pane stands on the page's playhead with frames of the page's missing between its own. */
export function paneHasGaps(runtime: Runtime = onlyRuntime()): boolean {
  return paneBootstrap(runtime) ? sessions(runtime).hasGaps() : false;
}

/** Say something to the page this scene is a pane of. */
export function toShell(message: ToShell, runtime: Runtime = onlyRuntime()): void {
  const boot = paneBootstrap(runtime);
  if (boot) tellShell(boot.index, message);
}

/**
 * What the pane's caption says after its title: the frame's label, the two
 * frames an in-between stands between, or that the last is being held.
 */
export function usePaneLabel(label: string | null): string | null {
  const runtime = useRuntime();
  const between = usePane((state) => state.between);
  const held = usePane((state) => state.held);
  if (label === null) return null;
  if (between) return `${frameLabel(between.from, runtime)}–${frameLabel(between.to, runtime)}`;
  return held ? `${label} · held at its last frame` : label;
}
