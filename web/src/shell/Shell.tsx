import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Strip } from "../panels/Strip";
import { Notices } from "../ui/Notice";
import { adaptiveChrome, hostedChrome } from "../lib/color";
import { frameCount, frameIndex, playable, travelFrames } from "../state/frame-list";
import { railIsDragged } from "../state/playhead";
import { beginSeek, endSeek, seekTo, seeking as handHolds } from "../state/seek";
import { ownPlayhead } from "../sync/playhead";
import { currentMotion, playheadAt, setMotion, syncMotion } from "../sync/split";
import { useScene } from "../state/store";
import { motionWanted } from "../viewer/blend";
import { sceneFrames, usePlayback } from "../state/playback";
import { layersWait, layerWait, type Waiting } from "../state/layer-wait";
import { waitsFor } from "../state/playback-buffer";
import { useSelection } from "../state/selection";
import { followFullscreen, immersiveClasses, useImmersive } from "../state/immersive";
import { evenSplitAt, layoutRects, type Divider, type Rect } from "./layout";
import { FOLDS, GAP, layoutChrome } from "./chrome";
import { useDrawer } from "../state/drawer";
import { DRAWER_SCENE_LEAST, drawerHeight, fitOf } from "../viewer/cover-rule";
import { onPull } from "../lib/bridge";
import { paneAt, panesPage, placeOnPlayhead } from "./protocol";
import { useShell } from "./store";
import { madePaneScenes, makePageCanvas, pageCanvas, PaneRoot } from "./PaneRoot";
import { rootElement, windowRuntime } from "../state/runtime";
import { GUTTER, onKey, setInset } from "./conversation";
import { clockTime, readClock, type Clock } from "./clock";
import { advancePlayback, nextPlaybackFrame, type PlaybackDirection, type PlaybackMode } from "../state/playback-mode";
import { typing } from "../ui/typing";

/** The page's own scene: the split's playhead, or a lone viewer's. */
const runtime = () => windowRuntime();

/**
 * A split page: one pane per scene, laid out as a tree, on one playhead.
 *
 * The list, the rail, the transport and the page's settings down the left
 * edge are the page's and move every pane together; everything else a pane
 * draws — its panel, its caption — is its own. Each pane is the whole viewer
 * for its scene, in this document (`PaneRoot`), and the panes stand in one flat
 * layer placed by the layout's numbers, because a subtree moved in the
 * document remounts. A pane put away keeps its element, hidden, for the same
 * reason.
 */
export function Shell() {
  const page = panesPage(runtime());
  const layout = useShell((state) => state.layout);
  const maximized = useShell((state) => state.maximized);
  const busy = useShell((state) => state.busy);
  const revealed = useShell((state) => state.revealed);
  const immersive = useImmersive((state) => immersiveClasses(state));
  const shown = useShell((state) => state.shown);
  // The first pane still open: a Workspace's first tab may have closed.
  const background = useShell((state) => state.panes.find((pane) => !pane.gone)?.background ?? "#ffffff");
  const chrome = useMemo(() => adaptiveChrome(background), [background]);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  // The canvas is made after the frames are laid out, which is when they
  // first say where they stand; told it is there, they say it again.
  const [canvasReady, setCanvasReady] = useState(pageCanvas() !== null);
  const [above, setAbove] = useState(0);

  useLayoutEffect(() => {
    const root = rootElement(runtime());
    // Its panes are elements of this document, so the rules for a lone
    // viewer's window size are not theirs; see `styles.css`.
    root.dataset.split = "";
    root.dataset.chromeAppearance = chrome.appearance;
    root.style.colorScheme = chrome.appearance;
    for (const [name, value] of Object.entries(hostedChrome(chrome))) root.style.setProperty(name, value);
    root.style.setProperty("--color-canvas", background);
  }, [chrome, background]);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    // How far glass the page lays over its top lets the top row's pictures run on up under it: the Workspace's tab
    // strip (`spec/desktop/workspace.md`); none on a page of its own.
    const measure = () => {
      setSize({ width: element.clientWidth, height: element.clientHeight });
      setAbove(Math.max(0, parseFloat(getComputedStyle(element).getPropertyValue("--shell-above")) || 0));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element || pageCanvas()) return;
    makePageCanvas(element);
    setCanvasReady(true);
  }, []);

  useLayoutEffect(() => {
    pageCanvas()?.resize(size.width, size.height, above);
  }, [size, above]);

  useEffect(() => {
    // A pane that has not loaded has nothing to report; asked for its state, it loads.
    const stopPull = onPull(() => {
      useShell.setState({ asked: true });
      stopPull();
    });
    return stopPull;
  }, []);

  useSharedClock();
  usePageKeys();

  const list = useListDrawer(size);
  const lead = useLeadingChrome(list.on);
  const { panes: rects, dividers } = useMemo(
    () => layoutRects(layout, { x: 0, y: 0, width: size.width, height: size.height }, GUTTER),
    [layout, size],
  );
  const whole = { x: 0, y: 0, width: size.width, height: size.height };
  const placed = (index: number) => (maximized === index ? whole : shown[index] ? rects.get(index) : undefined);
  const { folded, covered } = useInsets(lead, placed, { height: size.height, list: list.standing });
  const railFoot = useRailFoot(lead.rail, placed, size.height, list.standing);

  if (!page) return null;
  return (
    <div
      ref={box}
      className={`shell ${busy ? "shell-busy" : ""} ${immersive}`}
      data-shared=""
      data-revealed={revealed ? "" : undefined}
      data-fold={folded || undefined}
      data-covered={covered ? "" : undefined}
      data-list-drawer={list.on ? "" : undefined}
      data-rail-foot={railFoot > 0 ? (size.height - railFoot < DRAWER_SCENE_LEAST ? "tall" : "") : undefined}
      style={{ ["--shell-canvas" as string]: background, ["--drawer-h" as string]: `${list.height}px`, ["--rail-foot" as string]: `${railFoot}px` }}
    >
      {page.panes.map((entry, index) => {
        // A closed Workspace tab is unmounted, and its scene let go (`PaneRoot`); every other index stays put.
        if (entry.closed) return null;
        const rect = placed(index);
        const drawn = rect !== undefined && (maximized === null || maximized === index);
        return <PaneRoot key={index} index={index} rect={rect ?? whole} above={rect && rect.y <= 0 ? above : 0} shown={drawn} canvasReady={canvasReady} />;
      })}
      {maximized === null && dividers.map((divider) => <DividerHandle key={`${divider.path.join(".")}:${divider.index}`} divider={divider} />)}
      <Strip />
      <Notices />
    </div>
  );
}

/**
 * The page's list as a drawer along the page's foot, where the page is too narrow for it as a card (`fitOf`): whether it is one, how tall it is, and how much of the page it covers now, 0 while it is shut. It and a pane's panel are never open as drawers together: the one opened last stays.
 */
function useListDrawer(size: { width: number; height: number }): { on: boolean; height: number; standing: number } {
  const width = useSelection((state) => state.width);
  const open = useSelection((state) => state.open) && playable(runtime());
  const chrome = useScene((state) => state.settings.showChrome);
  const share = useDrawer((state) => state.share);
  const held = useDrawer((state) => state.held);
  const on = fitOf(size.width, size.height, width) === "drawer";
  useLayoutEffect(() => {
    const drawer = useDrawer.of(runtime()).getState();
    if (drawer.on !== on) drawer.setOn(on);
  }, [on]);
  const height = held ?? drawerHeight(size.height, share);
  const standing = on && open && chrome ? height : 0;

  const listOpen = standing > 0;
  const panels = useShell((state) => state.panes.map((pane) => (pane.drawer > 0 ? 1 : 0)).join(""));
  const before = useRef({ listOpen, panels });
  useEffect(() => {
    const was = before.current;
    before.current = { listOpen, panels };
    if (!listOpen) return;
    if (!was.listOpen) {
      madePaneScenes().forEach((scene, index) => {
        if (scene && panels[index] === "1") useScene.of(scene).getState().patch({ panelOpen: false });
      });
    } else if ([...panels].some((pane, index) => pane === "1" && was.panels[index] !== "1")) useSelection.of(runtime()).getState().setOpen(false);
  }, [listOpen, panels]);
  return { on, height, standing };
}

/** How far up from the page's foot the rail ends: above the list's drawer, and above the panel's of a pane it stands over. */
function useRailFoot(rail: number, placed: (index: number) => Rect | undefined, height: number, list: number): number {
  const drawers = useShell((state) => state.panes.map((pane) => pane.drawer).join(","));
  let foot = list;
  drawers.split(",").forEach((drawer, index) => {
    const rect = placed(index);
    if (rect && rect.x < rail && rect.y + rect.height >= height - 1) foot = Math.max(foot, Number(drawer));
  });
  return foot;
}

/** Each piece of the row the fold puts away, as the page draws it; see `FOLDS`. */
const PIECES: Record<(typeof FOLDS)[number], string> = {
  steps: ".strip-steps",
  window: ".strip-controls .window-toggle",
  transport: ".strip-controls .playback-split",
};

interface LeadingChrome {
  /** The rail's strip down the left, with its gap: what the leftmost panes keep their corner chrome clear of. */
  rail: number;
  /** Where the list, or the rail when the list is shut, ends. */
  edge: number;
  /** Each of `FOLDS`'s widths, kept from when it was last drawn while it is put away. */
  pieces: number[];
}

/** What the strip draws down the left, and the width of each piece of the row, read after every render. */
function useLeadingChrome(listDrawer: boolean): LeadingChrome {
  const [lead, setLead] = useState<LeadingChrome>({ rail: 0, edge: 0, pieces: FOLDS.map(() => 0) });
  // Heard only so this renders, and measures, when the list opens, shuts or
  // is dragged wider: the list is drawn by the strip, not here.
  useSelection((state) => (state.open ? state.width : 0));

  useLayoutEffect(() => {
    const box = (selector: string) => rootElement(runtime()).querySelector(selector)?.getBoundingClientRect();
    const rail = box(".frame-rail");
    const next: LeadingChrome = {
      rail: rail ? rail.right + GAP : 0,
      edge: (listDrawer ? undefined : box(".strip-frame-open .strip-pane")?.right) ?? rail?.right ?? 0,
      pieces: FOLDS.map((piece, index) => box(PIECES[piece])?.width || lead.pieces[index]),
    };
    if (JSON.stringify(next) !== JSON.stringify(lead)) setLead(next);
  });

  return lead;
}

/**
 * How far the page's own chrome reaches into each pane it stands over, told to
 * that pane, and how much of the row is put away for it; see `layoutChrome`.
 * A pane whose panel stands open as its whole free band has the row give way
 * altogether, all but the list's button: the band is the pane's up to its top
 * edge, as a lone viewer's panel is the window's.
 */
function useInsets(
  lead: LeadingChrome,
  placed: (index: number) => Rect | undefined,
  page: { height: number; list: number },
): { folded: number; covered: boolean } {
  const sheets = useShell((state) => state.panes.map((pane) => (pane.sheet ? 1 : 0)).join(""));
  const plan = layoutChrome({
    panes: (panesPage(runtime())?.panes ?? []).map((_, index) => placed(index)),
    sheets: [...sheets].map((sheet) => sheet === "1"),
    edge: lead.edge,
    rail: lead.rail && lead.rail - GAP,
    pieces: lead.pieces,
  });
  // The page's settings carry what the row has put away.
  useLayoutEffect(() => {
    if (useShell.getState().folded !== plan.folded) useShell.setState({ folded: plan.folded });
  }, [plan.folded]);

  // Every render, because every render may have moved a pane; a pane is told
  // only when its own numbers change.
  useEffect(() => {
    plan.insets.forEach((inset, index) => {
      const rect = placed(index);
      const bottom = rect ? rect.y + rect.height : 0;
      setInset(index, { ...inset, foot: Math.max(0, bottom - (page.height - page.list)), low: bottom >= page.height - 1 });
    });
  });
  return plan;
}

/**
 * What any pane waits for with the page's playhead at `index` heading to `next`: a fetched run's frames
 * (`state/playback-buffer.ts`) or a layer's (`state/layer-wait.ts`), on that pane's own frames: a page held waits
 * until every pane may resume.
 */
function panesWait(index: number, next: number | null, way: number, fps: number, held: boolean): Waiting {
  const waits = madePaneScenes().map((pane): Waiting => {
    const frames = pane ? sceneFrames(pane) : null;
    if (!pane || !frames) return null;
    const at = paneAt(pane), { stream } = frames;
    const place = placeOnPlayhead(at, frames.count, index);
    const from = "frame" in place ? place.frame : place.from;
    const ahead = next === null ? null : placeOnPlayhead(at, frames.count, next);
    const to = "from" in place ? place.to : ahead === null ? null : "frame" in ahead ? ahead.frame : ahead.to;
    const heading = to === from ? null : to;
    if (stream && waitsFor(stream, from, heading, way, fps, held)) return "frames";
    return layersWait(layerWait(pane), from, heading, held) ? "layers" : null;
  });
  return waits.find((waiting) => waiting === "frames") ?? waits.find(Boolean) ?? null;
}

/** How many frames the playhead may move on from `index` before a pane waits, looking no further than `reach`. */
function panesFree(index: number, direction: PlaybackDirection, mode: PlaybackMode, count: number, fps: number, reach: number): number {
  let at = { index, direction };
  for (let step = 0; step < reach; step += 1) {
    if (panesWait(at.index, nextPlaybackFrame(at.index, at.direction, mode, count), at.direction, fps, false)) return step;
    at = advancePlayback(at.index, at.direction, mode, count, 1);
  }
  return reach;
}

/**
 * The page's playhead: a motion set here and read by every pane for itself.
 *
 * Playing, it is a clock, which the page reads too, on its own frames, for the
 * list and the rail; it is set again whenever something other than time moves
 * the playhead — the rate, a step by hand while it plays, a tab that slept. At
 * rest it is where a hand put it: under the hand on the rail, or walking to
 * the frame a key or a release chose. Between one motion and the next, nothing
 * is said. While a pane waits for a fetched run's frames, the clock stands on
 * its frame at a rate of nought, so every pane holds that frame together, and
 * it is set going again from there when every pane may move on.
 */
function useSharedClock(): void {
  const playing = usePlayback((state) => state.playing);
  const seeking = usePlayback((state) => state.seeking);

  useEffect(() => {
    if (!playing || seeking || !playable(runtime())) return;
    const set = (phase: number, time = clockTime(), held = false): Clock => {
      const state = usePlayback.of(runtime()).getState();
      const clock: Clock = {
        since: time,
        index: state.index,
        phase,
        direction: state.direction,
        mode: state.mode,
        count: frameCount(runtime()),
        fps: held ? 0 : state.fps,
      };
      setMotion({ kind: "play", clock });
      return clock;
    };
    // A clock that arrived from the page's other window is taken as it is,
    // so both keep one clock rather than each starting its own from a frame.
    const arrived = currentMotion();
    const state = usePlayback.of(runtime()).getState();
    let clock =
      arrived.kind === "play" && arrived.clock.fps === state.fps && arrived.clock.mode === state.mode
        ? arrived.clock
        : set(0);
    let written = state.index;
    let last = performance.now();
    let crossed = 0;
    let counted = last;
    let handle = 0;

    const frame = (timestamp: number) => {
      handle = window.requestAnimationFrame(frame);
      const state = usePlayback.of(runtime()).getState();
      const now = currentMotion();
      if (now.kind === "play" && now.clock !== clock) {
        // The other window set the clock, and this one follows it.
        clock = now.clock;
        written = state.index;
      } else if (timestamp - last >= 1000) {
        // A tab that slept resumes one step on, not minutes of unseen frames later.
        state.advance(1);
        clock = set(0, clockTime(timestamp));
      } else if (state.index !== written) {
        clock = set(0, clockTime(timestamp));
      }
      last = timestamp;
      const time = clockTime(timestamp);
      let reading = readClock(clock, time);
      const restart = (phase: number, held: boolean) => {
        usePlayback.of(runtime()).setState({ index: reading.index, direction: reading.direction });
        clock = set(phase, time, held);
        reading = readClock(clock, time);
      };
      const held = clock.fps === 0;
      const waiting = reading.playing ? panesWait(reading.index, reading.next, reading.direction, state.fps, held) : null;
      if (waiting || held) for (const pane of [runtime(), ...madePaneScenes()]) if (pane) usePlayback.of(pane).getState().hold(waiting);
      if (Boolean(waiting) !== held) restart(0, Boolean(waiting));
      else if (!held && reading.playing) {
        // Every pane reads the clock on its own animation frame, which may be several frames on from the last,
        // so it is told beforehand where to stand: on the first frame ahead whose way on has not arrived.
        const reach = Math.ceil(clock.fps) + 2;
        const free = panesFree(reading.index, reading.direction, clock.mode, clock.count, state.fps, reach);
        const travelled = Math.floor(Math.min(clock.limit ?? Infinity, clock.phase + ((time - clock.since) * clock.fps) / 1000));
        const limit = free < reach ? travelled + free : undefined;
        if (limit === undefined && clock.limit !== undefined) restart(reading.phase, false);
        else if (limit !== clock.limit) {
          clock = { ...clock, limit };
          setMotion({ kind: "play", clock });
        }
      }
      if (reading.index !== usePlayback.of(runtime()).getState().index || !reading.playing) {
        usePlayback.of(runtime()).setState({ index: reading.index, direction: reading.direction, playing: reading.playing });
        crossed += 1;
      }
      written = reading.index;
      travelFrames(reading.phase, runtime());
      if (timestamp - counted >= 1000) {
        usePlayback.of(runtime()).getState().report((crossed * 1000) / (timestamp - counted));
        crossed = 0;
        counted = timestamp;
      }
    };
    handle = window.requestAnimationFrame(frame);

    const retime = usePlayback.of(runtime()).subscribe((state, previous) => {
      if (state.fps === previous.fps && state.mode === previous.mode) return;
      const now = currentMotion();
      if (now.kind === "play" && now.clock !== clock) return;
      const time = clockTime();
      clock = set(readClock(clock, time).phase, time);
    });
    return () => {
      window.cancelAnimationFrame(handle);
      retime();
      for (const pane of [runtime(), ...madePaneScenes()]) if (pane) usePlayback.of(pane).getState().hold(null);
      // Stopped here, the playhead rests where it stood. Stopped by the other
      // window, that window has already said where.
      const now = currentMotion();
      if (now.kind === "play" && now.clock === clock) setMotion({ kind: "still", at: usePlayback.of(runtime()).getState().index });
    };
  }, [playing, seeking]);

  useEffect(() => {
    // The index a `step` has just stood the playhead on, which is not walked to again: a pane spread over the rail
    // (Normalize) stands its frames between two of the rail's, and walking on to the rail's nearest would leave it
    // between two of its own.
    let stood: number | null = null;
    const steps = usePlayback.of(runtime()).subscribe((state, previous) => {
      const clockRuns = state.playing && !state.seeking;
      if (!clockRuns && !railIsDragged(runtime()) && state.index !== previous.index && state.index !== stood) stepTo(state.index);
    });
    const redraw = useShell.subscribe((state, previous) => {
      if (state.shown !== previous.shown || state.maximized !== previous.maximized) syncMotion();
    });
    // The page owns the playhead: a hand on its rail, or on a pane's plot,
    // moves the page's own rail and list and every pane with them.
    ownPlayhead({
      hold: () => beginSeek(runtime()),
      to: (position) => {
        if (!handHolds(runtime()) || frameCount(runtime()) < 2) return;
        seekTo(position, runtime());
        setMotion({ kind: "still", at: Math.max(0, Math.min(frameCount(runtime()) - 1, position)) });
      },
      release: () => {
        endSeek(runtime());
        if (!usePlayback.of(runtime()).getState().playing) stepTo(frameIndex(runtime()));
      },
      step: (frame) => {
        setMotion({ kind: "still", at: frame });
        stood = Math.round(frame);
        usePlayback.of(runtime()).getState().setIndex(Math.round(frame));
        stood = null;
      },
    });
    return () => {
      steps();
      redraw();
      ownPlayhead(null);
    };
  }, []);
}

/**
 * Walk the playhead from where it stands to frame `to`, the way a viewer walks
 * a step taken by hand: along its ease, in the time a transition takes, or at
 * once where transitions are off. Every pane walks it together.
 */
function stepTo(to: number): void {
  const from = playheadAt();
  const { transition, transitionDuration } = useScene.of(runtime()).getState().settings;
  if (from === to || transition !== "morph" || !motionWanted()) {
    setMotion({ kind: "still", at: to });
    return;
  }
  setMotion({ kind: "ease", from, to, since: clockTime(), duration: Math.max(1, transitionDuration) });
}

/** The page's keys when the page itself has focus rather than a pane. */
function usePageKeys(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // A pane took it, in the capture phase: a key that was the pane's own.
      if (event.defaultPrevented) return;
      // Read off the composed path: a pane's field sits in a shadow root, and
      // `event.target` here is its host, which used to take space from the
      // settings search.
      if (typing(event)) return;
      const target = event.composedPath()[0] as HTMLElement | null;
      // A divider and the rail take their own arrows.
      if (target?.closest?.('[role="separator"], [role="slider"]')) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (onKey(event.key)) event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    // The page's full-screen mode is the shell's, and its panes read the same store.
    const stopFollowing = followFullscreen(runtime());
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      stopFollowing();
    };
  }, []);
}

/** The line between two panes, and the wider handle that drags it. */
function DividerHandle({ divider }: { divider: Divider }) {
  const resize = useShell((state) => state.resize);
  const row = divider.direction === "row";
  const share = divider.share;

  const shareAt = (event: ReactPointerEvent) => {
    const at = row ? event.clientX : event.clientY;
    return (at - divider.start) / divider.span;
  };

  return (
    <div
      role="separator"
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-label="Resize the panes either side"
      aria-valuenow={Math.round(share * 100)}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      className={`shell-divider ${row ? "shell-divider-row" : "shell-divider-column"}`}
      style={{ left: divider.rect.x, top: divider.rect.y, width: divider.rect.width, height: divider.rect.height }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        useShell.setState({ busy: true });
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        resize(divider.path, divider.index, shareAt(event));
      }}
      onPointerUp={(event) => {
        event.currentTarget.releasePointerCapture(event.pointerId);
        useShell.setState({ busy: false });
      }}
      onDoubleClick={() => useShell.setState((state) => ({ layout: evenSplitAt(state.layout, divider.path) }))}
      onKeyDown={(event) => {
        const back = row ? "ArrowLeft" : "ArrowUp";
        const on = row ? "ArrowRight" : "ArrowDown";
        if (event.key !== back && event.key !== on) return;
        const step = event.shiftKey ? 0.1 : 0.02;
        resize(divider.path, divider.index, share + (event.key === on ? step : -step));
        event.preventDefault();
      }}
    />
  );
}

