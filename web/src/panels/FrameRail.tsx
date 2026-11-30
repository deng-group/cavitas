import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { setFrame, usePlayhead } from "../state/frame-list";
import { holdRail, travel } from "../state/playhead";
import { seeking } from "../state/seek";
import { playheadOf } from "../sync/playhead";
import { selectionOf } from "../state/selection";
import { sceneFrames, usePlayback } from "../state/playback";
import { type Runtime, useRuntime } from "../state/runtime";
import { motionWanted } from "../viewer/blend";

/**
 * The playhead: one fixed track down the left edge of the window.
 *
 * It is a surface of its own rather than a part of the list, and that is the
 * whole design. It stands in the same place, at the same size, whether the list
 * is open or shut and whether the frames are playing or stopped — so there is
 * one indicator for one fact, and nothing appears, moves or disappears to tell
 * you a thing that was already true. The scrollbar keeps the right edge and says
 * how far down the list is scrolled; this keeps the left and says which frame is
 * drawn. Two facts, two edges, neither borrowing the other's ten pixels.
 *
 * It carries no figures. The count is the list and the frame is the caption; a
 * position drawn as a position does not also need to be printed.
 *
 * It carries the steps instead. A gap that morphs is a hairline, a gap whose
 * correspondence was inferred is dashed, and a cut is a break in the track — so
 * a set of unrelated structures is a track of gaps, which is an honest picture
 * of what it is, and a reaction path is a solid line. A fetched run also
 * carries what is buffered, as a video's bar does: a light band over the
 * frames whose every piece the page holds.
 *
 * The head's position is a custom property rather than a style prop, because
 * while the frames run it is written by the clock sixty times a second and a
 * re-render per animation frame is a re-render spent moving one dot. Just as
 * importantly, React must not write the snapped frame over that live position:
 * a set advances its index before its picture arrives, so two writers make the
 * head flash forward and then back on every frame. The clock or hand owns the
 * property while it is live; React only settles it when neither does.
 */
/** The most segments the track is drawn in: past this a gap is under a pixel. */
const SEGMENTS = 400;

/** How loudly a verdict speaks when gaps share a segment: a cut is never hidden. */
const LOUDNESS: Record<string, number> = { none: 3, displacement: 2, prefix: 1, identical: 0 };

/**
 * The steps as the track draws them, at most `SEGMENTS` of them: a run of
 * gaps sharing a segment wears the loudest verdict among them, so three
 * thousand frames are a track a pixel a segment and one cut in them still
 * breaks it.
 */
function binned(verdicts: string[]): string[] {
  if (verdicts.length <= SEGMENTS) return verdicts;
  return Array.from({ length: SEGMENTS }, (_at, segment) => {
    const first = Math.floor((segment * verdicts.length) / SEGMENTS);
    const last = Math.floor(((segment + 1) * verdicts.length) / SEGMENTS);
    let loudest = verdicts[first];
    for (let gap = first + 1; gap < last; gap += 1) {
      if ((LOUDNESS[verdicts[gap]] ?? 0) > (LOUDNESS[loudest] ?? 0)) loudest = verdicts[gap];
    }
    return loudest;
  });
}

function rungs(count: number, runtime: Runtime): string[] {
  const frames = sceneFrames(runtime);
  // A fetched run is judged a block at a time as it is served, so its track
  // breaks at the cuts heard about so far and is whole elsewhere.
  if (frames?.stream) {
    const verdicts: string[] = Array.from({ length: Math.max(0, frames.count - 1) }, () => "identical");
    for (const into of frames.stream.gaps.cuts) if (into > 0) verdicts[into - 1] = "none";
    return binned(verdicts);
  }
  if (frames && frames.count > 1) {
    // A step the run carries no verdict for is one of its own frames to the next, drawn whole: the app's streamed
    // runs, and a Workspace's rail over them, carry none, and a track of nothing lost its colour below the grip.
    return binned(Array.from({ length: frames.count - 1 }, (_at, gap) => frames.steps[gap]?.rung ?? "identical"));
  }
  // A set carries each step's verdict on the document it arrives at, stamped by
  // Python when it found the runs; a member with none did not correspond.
  return binned(Array.from({ length: Math.max(0, count - 1) }, (_at, gap) => {
    const document = selectionOf(runtime)?.documents[gap + 1];
    return document?.periodicContext?.incoming?.step?.rung ?? "none";
  }));
}

/** How many of a fetched run's blocks the rail has heard judged, so it draws again as more are. */
function useHeardGaps(runtime: Runtime): number {
  const stream = sceneFrames(runtime)?.stream ?? null;
  return useSyncExternalStore(
    (listener) => stream?.onArrival(listener) ?? (() => {}),
    () => stream?.gaps.heard ?? 0,
  );
}

const NOTHING_BUFFERED: readonly (readonly [number, number])[] = [];

/** The frames a fetched run holds exact, as `[first, last]` runs; a new value only when they change. */
function useBuffered(runtime: Runtime): readonly (readonly [number, number])[] {
  const stream = sceneFrames(runtime)?.stream ?? null;
  return useSyncExternalStore(
    (listener) => stream?.onArrival(listener) ?? (() => {}),
    () => stream?.buffered ?? NOTHING_BUFFERED,
  );
}

export function FrameRail({ count }: { count: number }) {
  const runtime = useRuntime();
  const rail = useRef<HTMLDivElement>(null);
  const { index } = usePlayhead();
  // Whether there is a hand on it. The fraction itself deliberately is not
  // state: pointer movement is optimistic and writes the custom property in
  // the same event, without waiting for React or re-rendering the whole strip.
  // The handle follows the
  // pointer exactly rather than snapping frame by frame -- a control that
  // jumps ahead of the finger placing it is a control that feels broken -- and
  // the scene follows the nearest frame meanwhile. Letting go drops this, and
  // the handle settles onto the frame it chose.
  const [dragging, setDragging] = useState(false);
  const playing = usePlayback((state) => state.playing);
  const clockOwnsPosition = playing && motionWanted();

  // Keep the ref callback stable: changing it on each index render would
  // briefly detach the one element the clock writes to. The current position
  // is seeded when the element first arrives; subsequent idle positions are
  // settled by the layout effect below.
  const openingPosition = useRef(index / Math.max(1, count - 1));
  openingPosition.current = index / Math.max(1, count - 1);
  const connectRail = useCallback((node: HTMLDivElement | null) => {
    rail.current = node;
    holdRail(node, runtime);
    if (node) node.style.setProperty("--playhead", String(openingPosition.current));
  }, []);

  useLayoutEffect(() => {
    if (count > 1 && !clockOwnsPosition && !seeking(runtime)) travel(index / (count - 1), runtime);
  }, [clockOwnsPosition, count, index]);

  if (count < 2) return null;

  // Measured against the bar rather than against the cylinder: the bar already
  // runs from the grip's centre at one end to its centre at the other, which is
  // exactly the travel, so the ends are reachable and nothing here has to know
  // the cap or the grip's height.
  const fraction = (clientY: number): number | null => {
    const bar = rail.current?.querySelector(".frame-rail-track")?.getBoundingClientRect();
    if (!bar || bar.height <= 0) return null;
    return Math.max(0, Math.min(1, (clientY - bar.top) / bar.height));
  };

  const seek = (clientY: number) => {
    const at = fraction(clientY);
    if (at !== null) playheadOf(runtime).to(at * (count - 1));
  };

  const release = () => {
    if (!seeking(runtime)) return;
    setDragging(false);
    playheadOf(runtime).release();
  };

  const heard = useHeardGaps(runtime);
  const buffered = useBuffered(runtime);
  // Kept between renders only for a fetched run, whose track is as long as the
  // run and changes only when a block is judged; anything else is read afresh.
  const streamed = useMemo(() => (sceneFrames(runtime)?.stream ? rungs(count, runtime) : null), [count, heard, runtime]);
  const verdicts = streamed ?? rungs(count, runtime);
  return (
    <div
      ref={connectRail}
      className="frame-rail"
      role="slider"
      tabIndex={0}
      aria-label="Frame"
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={index + 1}
      // Live while the clock or a hand is moving it: the settling transition is
      // for the release and for a step taken by hand, and a transition on a
      // position being written sixty times a second is a handle that lags.
      data-live={clockOwnsPosition || dragging}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        // Taking hold marks the rail live in this event: the pointer should
        // not spend even one paint behind the stopped rail's settling
        // transition while React catches up.
        playheadOf(runtime).hold();
        setDragging(true);
        seek(event.clientY);
      }}
      onPointerMove={(event) => {
        if (seeking(runtime)) seek(event.clientY);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onFocus={() => usePlayback.of(runtime).getState().setSeeking(true)}
      onBlur={() => usePlayback.of(runtime).getState().setSeeking(false)}
      onKeyDown={(event) => {
        if (event.key === "ArrowDown" || event.key === "ArrowRight") setFrame(index + 1, runtime);
        if (event.key === "ArrowUp" || event.key === "ArrowLeft") setFrame(index - 1, runtime);
      }}
    >
      <div className="frame-rail-track" aria-hidden>
        {verdicts.map((rung, gap) => (
          <div key={gap} className="frame-rail-gap" data-rung={rung} />
        ))}
        {buffered.map(([first, last]) => (
          <div
            key={first}
            className="frame-rail-buffered"
            data-first={first}
            data-last={last}
            style={{ top: `${(first / (count - 1)) * 100}%`, height: `${((last - first) / (count - 1)) * 100}%` }}
          />
        ))}
        {/* Over the segments rather than under them: what has been played is
            one weight, and the steps are what is still ahead of the handle. */}
        <div className="frame-rail-played" />
      </div>
      {/* Move a zero-width carrier whose own height is exactly the grip's
          travel. A percentage transform is therefore the right distance and,
          unlike changing `top` every tick, stays on the compositor. */}
      <div className="frame-rail-head-travel" aria-hidden>
        <div className="frame-rail-head" />
      </div>
    </div>
  );
}
