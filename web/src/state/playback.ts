import type { PlaybackState } from "./playback-types";
import { read, type Frames } from "./playback-data";
import { DEFAULT_MODE } from "./playback-mode";
export { framesOf } from "./playback-data";
export type { Frames, SequenceData } from "./playback-data";
import { createStore } from "zustand/vanilla";
import { onlyRuntime, paneSlot, paneStore, type Runtime } from "./runtime";
import type { FramePoses, FramesDocument, RigidMoveDocument, SceneDocument, StepDocument, Vec3 } from "../types";
import { poseMoves, posedAgainst } from "../lib/guests";

import { useScene } from "./store";
import { hasSelection, useSelection } from "./selection";
import { cellDamping } from "../lib/cell-damping";
import { hostsMembers, showMember } from "./member";
import { layersWait, layerWait, type Waiting } from "./layer-wait";
import { waitsFor, waitsOnStore } from "./playback-buffer";
import { recordWait } from "../lib/probe";
import { advancePlayback, nextPlaybackFrame, startPlayback } from "./playback-mode";

/**
 * The sequence the scene on screen carries, or null when it carries none.
 *
 * A mutable module value rather than a constant, because a selection whose
 * members are trajectories swaps the scene under it: pick member four, press
 * play, pick member five, and the frames are member five's. That the two
 * features compose without either special-casing the other is the evidence the
 * split between them is in the right place.
 *
 * It is not in the store for the reason nothing large is: it never changes
 * except when the document does, and nothing re-renders when it arrives.
 */
interface Sequence {
  frames: Frames | null;
  arrival: Float32Array | null;
}

const sequenceOf = paneSlot((runtime): Sequence => ({
  frames: read(useScene.of(runtime).getState().document.frames, runtime),
  arrival: null,
}));

export function sceneFrames(runtime: Runtime = onlyRuntime()): Frames | null {
  return sequenceOf(runtime).frames;
}

/**
 * The sequence as it arrived, kept only once a guest has actually been turned.
 *
 * `frames.positions` is what everything draws from — the texture upload binds
 * straight into it, the morph reads it, the CPU list for picking is written out
 * of it — so a guest is turned by writing the turned coordinates *into* it and
 * leaving every one of those readers alone. That is only safe if the numbers
 * the file arrived with survive somewhere, because the next keystroke is read
 * against them rather than composed onto what the last one wrote.
 *
 * It is a copy of the whole block, which for the largest sequence this package
 * documents is 72 MB, so it is taken at the first pose that says anything and
 * not before. A scene nobody edits pays nothing.
 */

/** Whether the scene on screen has more than one frame, which shows the control. */
export function hasPlayback(runtime: Runtime = onlyRuntime()): boolean {
  const { frames } = sequenceOf(runtime);
  return Boolean(frames && frames.count > 1);
}

/**
 * Whether two documents carry one sequence.
 *
 * A cavity search answers with a whole new document, and the frames block in it
 * is the one the page already had, copied across unchanged. That is the same
 * sequence arriving under new markers, not a new one: its coordinates are the
 * ones already decoded, the viewport keeps the textures it drew them into, and
 * a guest turned afterwards has to be written into those. Decoding it a second
 * time left the page with two copies of the band, one drawn and one posed.
 */
export function sameSequence(
  before: FramesDocument | undefined,
  after: FramesDocument | undefined,
): boolean {
  if (!before || !after) return before === after;
  return (
    before.count === after.count &&
    before.sites === after.sites &&
    before.positions === after.positions &&
    before.present === after.present
  );
}

/**
 * A Workspace's rail, rebuilt as its tabs and its distribution change (`sharedPlayhead` in `state/defaults.ts`).
 *
 * Unlike a scene that came from somewhere else, the playhead stays where it stood, held to the new rail's end:
 * opening a tab beside a run is not a reason to send the run back to its first frame.
 */
export function replaceRail(document: SceneDocument, runtime: Runtime = onlyRuntime()): void {
  const sequence = sequenceOf(runtime);
  useScene.of(runtime).setState({ document, base: document });
  sequence.frames = read(document.frames, runtime);
  sequence.arrival = null;
  const count = sequence.frames?.count ?? 1;
  const playback = usePlayback.of(runtime);
  const { index } = playback.getState();
  if (index > count - 1) playback.setState({ index: Math.max(0, count - 1) });
  if (count < 2 && playback.getState().playing) playback.setState({ playing: false, seeking: false });
}

/**
 * Follow the scene, so a member's own frames replace the last member's.
 *
 * The playhead resets rather than carrying over: frame thirty-seven of one
 * structure has nothing to do with frame thirty-seven of another, and a
 * playhead that stayed put would be pointing at a coincidence.
 */
export function watchScene(runtime: Runtime = onlyRuntime()): () => void {
  const sequence = sequenceOf(runtime);
  let showing = useScene.of(runtime).getState().document;
  let damping = cellDamping(useScene.of(runtime).getState().settings);
  // A run whose frames a host hands over opens on its first frame as read; drawn in its damped cell, it is asked for
  // again, so the frame on screen is in that cell from the start and the loop back to it does not jump.
  if (damping > 1 && hostsMembers(runtime)) {
    queueMicrotask(() => { if (hasSelection(runtime)) showMember(useSelection.of(runtime).getState().cursor, runtime); });
  }
  return useScene.of(runtime).subscribe((state) => {
    // The damping asked for changed: a run whose frames are each a scene asks for the frame on screen again.
    const asked = cellDamping(state.settings);
    if (asked !== damping && state.document === showing) {
      damping = asked;
      if (hostsMembers(runtime) && hasSelection(runtime)) showMember(useSelection.of(runtime).getState().cursor, runtime);
      return;
    }
    damping = asked;
    if (state.document === showing) return;
    const same = sameSequence(showing.frames, state.document.frames);
    showing = state.document;
    if (same) return;
    sequence.frames?.stream?.dispose();
    sequence.frames = read(state.document.frames, runtime);
    sequence.arrival = null;
    // A page that carries its sequence.frames as separate documents changes document on
    // every step, and that is the playhead moving rather than a different scene
    // arriving: the clock keeps running across it. Only a scene that came from
    // somewhere else stops playback.
    const playback = usePlayback.of(runtime).getState();
    const stepping = hasSelection(runtime) && playback.playing;
    usePlayback.of(runtime).setState({
      index: 0,
      playing: stepping || (Boolean(state.document.frames?.autoplay) && (sequence.frames?.count ?? 0) > 1),
      fps: state.document.frames?.fps ?? playback.fps,
      mode: state.document.frames?.mode ?? DEFAULT_MODE,
      direction: 1,
      // Stepping a selection swaps its document on every frame. If that swap
      // came from a hand on the rail, the hand still owns the playhead; clearing
      // this here would restart the clock underneath a stationary pointer.
      seeking: stepping ? playback.seeking : false,
      achieved: 0,
      buffering: false,
      fromStore: false,
    });
  });
}

/**
 * Write each guest where the panel now has it, in every frame of the sequence.
 *
 * Each frame is posed by its own record: a pose belongs to the frame it was
 * typed on, and a frame nobody touched stays as it arrived. The pose is read
 * against the frame it is applied to rather than against the reference frame:
 * a band is a guest moving, so the body the document carries describes one
 * image of it and misplaces it in all the others. See `lib/guests.ts`.
 *
 * Every guest is restored from the arrival data first, so clearing a field puts
 * the molecule back exactly where its frame had it, and a guest whose sites the
 * frame does not hold is left alone rather than invented.
 */
export function poseFrames(scene: SceneDocument, framePoses: FramePoses, runtime: Runtime = onlyRuntime()): void {
  const sequence = sequenceOf(runtime);
  // A fetched sequence is posed nowhere: there is no block of every frame to
  // write the turned guest into, only the sequence.frames near the playhead.
  if (!sequence.frames || sequence.frames.stream) return;
  const edited = Object.keys(framePoses).length > 0;
  if (!edited && !sequence.arrival) return;
  if (!sequence.arrival) sequence.arrival = sequence.frames.positions.slice();
  const { count, sites, positions } = sequence.frames;
  const source = sequence.arrival;
  // The whole block rather than this scene's guests: a search can rename or
  // drop the guest a pose was written for, and its atoms must still go home.
  positions.set(source);
  for (const [key, poses] of Object.entries(framePoses)) {
    const frame = Number(key);
    if (frame >= count) continue;
    const presence = framePresence(frame, runtime);
    for (const guest of scene.guests) {
      const pose = poses[guest.label];
      if (!pose || !poseMoves(pose)) continue;
      if (presence && guest.sites.some((site) => !presence[site])) continue;
      const held = guest.sites.map((site) => {
        const at = (frame * sites + site) * 3;
        return [source[at], source[at + 1], source[at + 2]] as Vec3;
      });
      const placed = posedAgainst(guest, pose, held);
      guest.sites.forEach((site, atom) => {
        const at = (frame * sites + site) * 3;
        positions[at] = placed[atom][0];
        positions[at + 1] = placed[atom][1];
        positions[at + 2] = placed[atom][2];
      });
    }
  }
}

/**
 * One frame's coordinates as the file had them, before any hand touched them.
 *
 * A pose is read against the arrangement it is applied to, so whatever asks
 * "where would the guest be at these angles" has to be answered from the
 * numbers the frame arrived with -- otherwise the second keystroke turns a
 * molecule the first one already turned, and clearing the fields would not put
 * it back. The drawn coordinates are the posed ones; these are their origin.
 */
export function frameArrival(index: number, into?: Vec3[], runtime: Runtime = onlyRuntime()): Vec3[] {
  const sequence = sequenceOf(runtime);
  if (!sequence.frames) return [];
  const clamped = Math.max(0, Math.min(sequence.frames.count - 1, Math.trunc(index)));
  const source = sequence.arrival ?? sequence.frames.frame(clamped);
  const start = sequence.arrival ? clamped * sequence.frames.sites * 3 : 0;
  const out = into ?? new Array<Vec3>(sequence.frames.sites);
  for (let site = 0; site < sequence.frames.sites; site += 1) {
    const at = start + site * 3;
    const point = out[site] ?? (out[site] = [0, 0, 0]);
    point[0] = source[at];
    point[1] = source[at + 1];
    point[2] = source[at + 2];
  }
  return out;
}

/** One frame's coordinates, as the position list the models are written from. */
export function frameCoordinates(index: number, into?: Vec3[], runtime: Runtime = onlyRuntime()): Vec3[] {
  const { frames } = sequenceOf(runtime);
  return frameCoordinatesOf(frames, index, into);
}

export function frameCoordinatesOf(sequence: Frames | null, index: number, into?: Vec3[]): Vec3[] {
  if (!sequence) return [];
  const source = sequence.frame(index);
  const out = into ?? new Array<Vec3>(sequence.sites);
  for (let site = 0; site < sequence.sites; site += 1) {
    const at = site * 3;
    // Written into the point already there when there is one. Assigning a fresh
    // triple per site would defeat the `into` the callers pass precisely so
    // that a morph in flight allocates nothing per display frame.
    const point = out[site] ?? (out[site] = [0, 0, 0]);
    point[0] = source[at];
    point[1] = source[at + 1];
    point[2] = source[at + 2];
  }
  return out;
}

/** Which sites one frame actually has, or null when it has all of them. */
export function framePresence(index: number, runtime: Runtime = onlyRuntime()): Uint8Array | null {
  const { frames } = sequenceOf(runtime);
  return framePresenceOf(frames, index);
}

export function framePresenceOf(sequence: Frames | null, index: number): Uint8Array | null {
  if (!sequence?.present) return null;
  const start = index * sequence.sites;
  return sequence.present.subarray(start, start + sequence.sites);
}

/**
 * How the step from one frame to the next was matched, or null when unknown.
 *
 * A scene written before steps existed carries none, and its gaps are treated
 * as given -- which is what they were, because the only sequences that could
 * be built then were ones whose site lists already agreed.
 */
export function stepBetween(from: number, to: number, runtime: Runtime = onlyRuntime()): StepDocument | null {
  const { frames } = sequenceOf(runtime);
  return stepBetweenOf(frames, from, to);
}

function stepBetweenOf(sequence: Frames | null, from: number, to: number): StepDocument | null {
  if (!sequence || Math.abs(to - from) !== 1) return null;
  return sequence.steps[Math.min(from, to)] ?? null;
}

/**
 * Whether the step from one frame to the next may be interpolated at all.
 *
 * Three things stop it, and each is a statement rather than a limitation: a
 * step whose correspondence could not be found has nothing to slide, a jump
 * over more than one gap would draw a straight line through frames the
 * sequence says are not on it, and the wrap from the last frame to the first
 * is not a step the data contains.
 */
export function stepMorphs(from: number, to: number, runtime: Runtime = onlyRuntime()): boolean {
  const { frames } = sequenceOf(runtime);
  return stepMorphsOf(frames, from, to);
}

export function stepMorphsOf(sequence: Frames | null, from: number, to: number): boolean {
  if (Math.abs(to - from) !== 1) return false;
  const step = stepBetweenOf(sequence, from, to);
  return step ? step.rung !== "none" : true;
}

/**
 * The units that turned across one step, or none.
 *
 * Empty is the common answer and the cheap one: a unit is shipped only when it
 * both frames hold it whole, it moved rigidly rather than deforming, and it
 * turned at least five degrees -- under which the arc it cuts is thinner than a
 * pixel and the straight line is the same picture for less.
 */
export function rigidTurns(from: number, to: number, runtime: Runtime = onlyRuntime()): RigidMoveDocument[] {
  const { frames } = sequenceOf(runtime);
  return rigidTurnsOf(frames, from, to);
}

export function rigidTurnsOf(sequence: Frames | null, from: number, to: number): RigidMoveDocument[] {
  if (!sequence || Math.abs(to - from) !== 1) return [];
  const moves = sequence.rigidMoves[Math.min(from, to)] ?? [];
  return to > from ? moves : moves.map(move => ({ ...move, start: move.end, end: move.start,
    quaternion: move.quaternion.map((v, i) => i === 0 ? v : -v) }));
}

/**
 * The units that turned across one gap, in the sequence's own direction.
 *
 * `rigidTurns` answers for a step, and reverses the table when the step is
 * taken backwards. A curve through four frames is not a step and has no
 * direction to reverse into: the rotations either side of the gap are composed
 * with it, and they are all stated forwards. So this is the table as Python
 * shipped it, indexed by gap, and out of range is simply no gap.
 */
export function forwardTurns(gap: number, runtime: Runtime = onlyRuntime()): RigidMoveDocument[] {
  const { frames } = sequenceOf(runtime);
  return forwardTurnsOf(frames, gap);
}

export function forwardTurnsOf(sequence: Frames | null, gap: number): RigidMoveDocument[] {
  if (!sequence || gap < 0 || gap >= sequence.count - 1) return [];
  return sequence.rigidMoves[gap] ?? [];
}

/** Whether two frames hold the same sites, which decides how a step is drawn. */
export function sameSites(from: number, to: number, runtime: Runtime = onlyRuntime()): boolean {
  const { frames } = sequenceOf(runtime);
  return sameSitesOf(frames, from, to);
}

export function sameSitesOf(sequence: Frames | null, from: number, to: number): boolean {
  const before = framePresenceOf(sequence, from);
  const after = framePresenceOf(sequence, to);
  if (!before || !after) return true;
  for (let site = 0; site < before.length; site += 1) {
    if (before[site] !== after[site]) return false;
  }
  return true;
}

/**
 * The two frames outside a step, which are what curve its path.
 *
 * `viewer/glide.ts` draws the step from `from` to `to` as a cubic through four
 * frames, and these are the other two. A neighbour is taken only where it is
 * genuinely the next sample of the same motion: inside the sequence, across a
 * gap the correspondence matched, and holding the same sites. Where it is not,
 * the step's own endpoint stands in for it, which gives the curve a one-sided
 * tangent there and extrapolates nothing past the data.
 *
 * Returned in the order the weights want them: `[before, after]`.
 */
export function pathFrames(from: number, to: number, runtime: Runtime = onlyRuntime()): [number, number] {
  const { frames } = sequenceOf(runtime);
  return pathFramesOf(frames, from, to);
}

export function pathFramesOf(sequence: Frames | null, from: number, to: number): [number, number] {
  if (!sequence) return [from, to];
  const usable = (edge: number, inner: number): boolean =>
    edge >= 0 && edge < sequence.count && stepMorphsOf(sequence, Math.min(edge, inner), Math.max(edge, inner)) && sameSitesOf(sequence, edge, inner);
  const before = from + (from - to);
  const after = to + (to - from);
  return [usable(before, from) ? before : from, usable(after, to) ? after : to];
}

/** The slowest and fastest rates the control offers, in frames a second. */
export const FPS_RANGE = { min: 0.01, max: 60 } as const;

function clampFps(fps: number): number {
  return Math.max(FPS_RANGE.min, Math.min(FPS_RANGE.max, Number(fps) || FPS_RANGE.min));
}

/** Milliseconds a playing run waits for a layer's frame before the spinner says so. */
const SAID_AFTER = 300;

export const usePlayback = paneStore((runtime) => {
  let heldSince: number | null = null;
  const count = () => sequenceOf(runtime).frames?.count ?? 1;
  const opened = useScene.of(runtime).getState().document.frames;
  return createStore<PlaybackState>((set, get) => ({
  index: Math.max(0, Math.min(count() - 1, opened?.start ?? 0)),
  playing: Boolean(opened?.autoplay) && (sequenceOf(runtime).frames?.count ?? 0) > 1,
  mode: opened?.mode ?? DEFAULT_MODE,
  direction: 1,
  seeking: false,
  fps: clampFps(opened?.fps ?? 12),
  achieved: 0,
  preview: false,
  buffering: false,
  fromStore: false,
  setIndex: (index) =>
    set({ index: Math.max(0, Math.min(count() - 1, Math.trunc(index))) }),
  advance: (steps) => {
    const stream = sequenceOf(runtime).frames?.stream;
    const state = get();
    const { has } = layerWait(runtime), landing = advancePlayback(state.index, state.direction, state.mode, count(), steps);
    if (!stream && has(landing.index, false)) {
      set(landing);
      return steps;
    }
    let reached = { index: state.index, direction: state.direction, playing: state.playing };
    let taken = 0;
    while (taken < steps && reached.playing) {
      const next = advancePlayback(reached.index, reached.direction, state.mode, count(), 1);
      if ((stream && !stream.exact(next.index)) || !has(next.index, false)) break;
      reached = next;
      taken += 1;
    }
    set(reached);
    return taken;
  },
  nextFrame: () => {
    const state = get();
    if (state.buffering) return null;
    return nextPlaybackFrame(
      state.index,
      state.direction,
      state.mode,
      count(),
    );
  },
  waits: () => {
    const stream = sequenceOf(runtime).frames?.stream;
    const state = get();
    const next = nextPlaybackFrame(state.index, state.direction, state.mode, count());
    stream?.loop(state.mode === "loop");
    const waiting: Waiting = !state.playing ? null : stream && waitsFor(stream, state.index, next, state.direction, state.fps, state.buffering) ? "frames"
      : layersWait(layerWait(runtime), state.index, next, state.buffering) ? "layers" : null;
    get().hold(waiting);
    return waiting !== null;
  },
  hold: (waiting) => {
    const state = get(), buffering = waiting !== null;
    const stream = sequenceOf(runtime).frames?.stream;
    if (!buffering) heldSince = null;
    else heldSince ??= performance.now();
    // A layer's frame is often a moment away: a wait for nothing else is said once it has lasted, so the spinner does not blink.
    const brief = waiting === "layers" && performance.now() - heldSince! < SAID_AFTER;
    const fromStore = buffering && (brief || (Boolean(stream) && waitsOnStore(stream!, state.index, state.direction, state.fps)));
    if (buffering === state.buffering && fromStore === state.fromStore) return;
    const spinning = (on: boolean, quiet: boolean) => on && !quiet;
    if (spinning(buffering, fromStore) !== spinning(state.buffering, state.fromStore)) recordWait(spinning(buffering, fromStore));
    if ((buffering && fromStore) !== (state.buffering && state.fromStore)) recordWait(buffering && fromStore, true);
    set({ buffering, fromStore });
  },
  setFps: (fps) =>
    set({ fps: clampFps(fps) }),
  setSeeking: (seeking) => {
    // A hand on the rail is never held back, and the clock it stops waits for nothing.
    if (seeking) get().hold(null);
    set({ seeking });
  },
  setPlaying: (playing) =>
    set((state) =>
      playing
        ? startPlayback(state.index, state.direction, state.mode, count())
        : { playing: false, seeking: false, achieved: 0, buffering: false, fromStore: false },
    ),
  toggle: () => get().setPlaying(!get().playing),
  report: (achieved) => set({ achieved }),
  }));
});

export { whenExact } from "./when-exact";
