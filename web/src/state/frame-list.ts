/**
 * One index over everything a page holds more than one of.
 *
 * A page carries its frames in one of two shapes and the reader is meant to
 * know about neither. A run of structures that correspond -- same atoms, same
 * cell -- rides as one scene document plus packed coordinates, because a frame
 * of it costs twelve bytes an atom. Structures that do not correspond ride as
 * whole documents, because there is nothing between them to share. Those are
 * storage decisions, taken from the data by Python; what is on screen is a
 * list of frames with a playhead in it either way.
 *
 * So this is the index space the transport, the clock and the caption all read.
 * `count` is how many frames the page has, `index` is which one is drawn, and
 * `step` moves it -- and each resolves to the playhead inside a document or to
 * the member cursor across documents without the caller knowing which.
 */
import { layerWait } from "./layer-wait";
import { sceneFrames, usePlayback } from "./playback";
import { onlyRuntime, useRuntime, type Runtime } from "./runtime";
import { hasSelection, memberNamed, selectionOf, useSelection } from "./selection";
import { showMember } from "./member";
import { publishPlayhead, travel } from "./playhead";

/** Whether the page holds more than one frame, in either shape. */
export function playable(runtime: Runtime = onlyRuntime()): boolean {
  return frameCount(runtime) > 1;
}

export function frameCount(runtime: Runtime = onlyRuntime()): number {
  const frames = sceneFrames(runtime);
  if (frames && frames.count > 1) return frames.count;
  return hasSelection(runtime) ? (selectionOf(runtime)?.items.length ?? 0) : (frames?.count ?? 0);
}

/**
 * Whether the playhead lives inside this document rather than across documents.
 *
 * Read off the document, because the document is what the playhead moves in.
 * That makes it a different question from `memberNamed` in `state/selection.ts`,
 * which asks whether an index names a member the session holds a document for,
 * and the difference is not pedantry: a set whose members are themselves
 * sequences has a playhead inside the open document *and* members to ask for,
 * so one boolean cannot answer both. Every module that needs either asks the
 * function for that one; neither is worked out again anywhere else.
 */
export function framesInScene(runtime: Runtime = onlyRuntime()): boolean {
  const frames = sceneFrames(runtime);
  return Boolean(frames && frames.count > 1);
}

export function frameIndex(runtime: Runtime = onlyRuntime()): number {
  return framesInScene(runtime) ? usePlayback.of(runtime).getState().index : useSelection.of(runtime).getState().cursor;
}

/** Move the playhead to an exact frame, wherever that frame is stored. */
export function setFrame(index: number, runtime: Runtime = onlyRuntime()): void {
  const last = Math.max(0, frameCount(runtime) - 1);
  const wanted = Math.max(0, Math.min(last, Math.trunc(index)));
  if (framesInScene(runtime)) {
    usePlayback.of(runtime).getState().setIndex(wanted);
    return;
  }
  // Both, and in this order: the cursor is what the list highlights and what
  // the next step counts from, and the document is what is drawn. A swap
  // without the cursor leaves the list pointing at the frame before.
  useSelection.of(runtime).getState().setCursor(wanted);
  showMember(wanted, runtime);
  // Playing and a hand on the rail say themselves where the head stands between two members.
  const { playing, seeking } = usePlayback.of(runtime).getState();
  if (!playing && !seeking) publishPlayhead(wanted, runtime);
}

/**
 * Advance the playhead, wrapping at the end.
 *
 * The frames loop: these are read rather than watched out, and a sequence that
 * halted on its last frame read as one that had broken. A packed run defers to
 * the playback store, which knows the mode the scene asked for; members have no
 * mode of their own and always come round again.
 */
export function stepFrame(steps: number, runtime: Runtime = onlyRuntime()): void {
  setFrame(frameIndex(runtime) + steps, runtime);
}

/**
 * The clock's own step, which is not the same as a press of the arrow.
 *
 * Stepping by hand stops at the ends -- a set is not a carousel, and looping
 * silently back to the first frame loses somebody's place. Playing comes round
 * again, and a packed run defers to the playback store because it is the one
 * that knows the mode the scene asked for. Keeping them apart matters for a
 * second reason: the store's `advance` carries the play state with it, so an
 * arrow routed through it would start playback nobody pressed play for.
 */
export function advanceFrames(steps: number, runtime: Runtime = onlyRuntime()): number {
  if (framesInScene(runtime)) return usePlayback.of(runtime).getState().advance(steps);
  const count = frameCount(runtime);
  if (count < 2) return 0;
  const { cursor: at, loading } = useSelection.of(runtime).getState();
  // A frame still on its way is waited for: asked past it, a run slower to arrive than to play would never show one.
  if (loading !== null) return 0;
  const to = (((at + steps) % count) + count) % count;
  if (!layerWait(runtime).has(to, false)) return 0;
  setFrame(to, runtime);
  return steps;
}

/**
 * Start or stop the clock, whichever shape the frames are in.
 *
 * The playback store decides for itself when it holds the frames, because it
 * knows the mode the scene asked for and where a `once` restarts from. Members
 * have neither, so this only says whether the clock runs; `stepFrame` above is
 * what it does while it does.
 */
export function togglePlay(runtime: Runtime = onlyRuntime()): void {
  const state = usePlayback.of(runtime).getState();
  if (framesInScene(runtime)) {
    state.toggle();
    return;
  }
  if (frameCount(runtime) < 2) return;
  usePlayback.of(runtime).setState({ playing: !state.playing, seeking: false, achieved: 0 });
}

/** The caption for the frame on screen: the run's label, or the member's name. */
export function frameLabel(index: number, runtime: Runtime = onlyRuntime()): string {
  if (framesInScene(runtime)) return sceneFrames(runtime)?.labels[index] ?? "";
  const item = selectionOf(runtime)?.items[index];
  return item ? (item.title || item.name || "") : "";
}

/** The playhead as a component reads it, re-rendering wherever it is kept. */
export function usePlayhead(): { index: number; count: number } {
  const runtime = useRuntime();
  const inside = usePlayback((state) => state.index);
  const cursor = useSelection((state) => state.cursor);
  return { index: framesInScene(runtime) ? inside : cursor, count: frameCount(runtime) };
}

/**
 * Whether the list's rows are members the playhead does not walk: a set whose members are runs of their own, where the
 * playhead, its arrows and its rail move inside the member that is open and a row opens a member.
 */
export function rowsAreMembers(runtime: Runtime = onlyRuntime()): boolean {
  return framesInScene(runtime) && hasSelection(runtime) && memberNamed(0, runtime) !== null;
}

/** Put row `index` of the list on screen: the member it names, or the frame. */
export function openRow(index: number, runtime: Runtime = onlyRuntime()): void {
  if (!rowsAreMembers(runtime)) return setFrame(index, runtime);
  useSelection.of(runtime).getState().setCursor(index);
  showMember(index, runtime);
}

/**
 * Whether one row is the frame on screen, or the member that is open, without subscribing every row to the
 * numeric cursor. The boolean selectors change for only the row being left and
 * the row being entered; a long open list therefore does not re-render every
 * member on every playback tick just to discover that almost all stayed false.
 */
export function useFrameSelected(index: number): boolean {
  const runtime = useRuntime();
  const inside = usePlayback((state) => state.index === index);
  const cursor = useSelection((state) => state.cursor === index);
  return framesInScene(runtime) && !rowsAreMembers(runtime) ? inside : cursor;
}

/**
 * Where the playhead stands part way between one frame and the next.
 *
 * The clock hands this out on every animation frame, so the rail travels at the
 * rate the frames do rather than jumping once a frame and standing still in
 * between. It is published here because this is the module that knows whether
 * the next frame is inside this document or the next document along, and the
 * two are half a step apart in when their motion runs -- see below. It must not
 * depend on the scene morphing either: a sequence played with transitions off
 * still has a playhead that is moving.
 */
export function travelFrames(phase: number, runtime: Runtime = onlyRuntime()): void {
  const count = frameCount(runtime);
  if (count < 2) return;
  const at = frameIndex(runtime);
  const held = Math.max(0, Math.min(1, phase));
  if (!framesInScene(runtime)) {
    // A set is one document per frame, and the document arrives *before* the
    // motion into it: the index lands on the next member and the slide onto it
    // then fills the interval. So the picture during that interval is between
    // the member before and this one, and the head says so -- otherwise it
    // reaches the last frame a whole step before the scene does.
    const position = Math.max(0, at - 1 + held);
    travel(position / (count - 1), runtime);
    publishPlayhead(position, runtime);
    return;
  }
  // A sequence is drawn between two frames of one document, so the index is
  // where the picture starts from and the phase is how far past it the tween
  // has gone. The wrap at the end of a loop is not a step the data contains,
  // so the head holds at the last frame rather than sweeping back up the track.
  const next = usePlayback.of(runtime).getState().nextFrame();
  const adjacent = next !== null && Math.abs(next - at) === 1;
  const ahead = adjacent ? (next - at) * held : 0;
  travel((at + ahead) / (count - 1), runtime);
  publishPlayhead(at + ahead, runtime);
}

/** The head on an exact frame, which is where it stands whenever no clock runs. */
export function settleFrames(runtime: Runtime = onlyRuntime()): void {
  const count = frameCount(runtime);
  if (count < 2) return;
  travel(frameIndex(runtime) / (count - 1), runtime);
  publishPlayhead(frameIndex(runtime), runtime);
}
