import { onlyRuntime, paneSlot, type Runtime } from "../state/runtime";
import { pointsIn } from "../document/sites";
import type { RigidMoveDocument, SitePoints, Vec3 } from "../types";
import { morphedCoordinates } from "./rigid";
import { blendInto, flattenInto } from "./playback-companion";
import type { FrameData, Positions } from "./gl/positions";
import {
  forwardTurnsOf,
  frameCoordinatesOf,
  framePresenceOf,
  pathFramesOf,
  rigidTurnsOf,
  sameSitesOf,
  stepMorphsOf,
  type Frames,
} from "../state/playback";
import { glideInto, glideUnitsInto, pathWeights, type Track } from "./glide";
import { recordBound } from "../lib/probe";
import { stagingFor } from "./playback-staging";
import { frameIndex, framesInScene } from "../state/frame-list";
import { useScene } from "../state/store";

/**
 * Playing a sequence, which is now one texture write and a draw.
 *
 * **There is one tier.** The renderer this replaces had two, and the whole
 * apparatus existed because its only dirty flag was `molObj = null` and both
 * doors — a new atom list, a new style — led to the same full re-mesh. So a
 * frame had to be drawn either by rebuilding the scene (correct, expensive) or
 * by reaching through the library into the vertex buffers of every mesh and
 * writing atom centres into them directly (fast, and resting on the fact that
 * every vertex of a sphere imposter *is* its atom centre). There was a cache of
 * those buffers, a budget for it, a background warming loop to fill it, a
 * presence mask to say which frames it fitted, and a test asserting that the
 * two tiers drew the same pixels.
 *
 * All of that is gone. Positions live in a texture, one texel per site, so a
 * frame is `sites × 4 × 4` bytes uploaded once — 160 kB at ten thousand atoms,
 * and no more than that however far the lattice is repeated or however many
 * bonds there are, because a sphere carries its *site index* and a stick
 * carries two. Nothing is rebuilt, nothing is cached, nothing needs warming.
 *
 * **A tween is a uniform.** Both frames are bound at once and the shader does
 * `mix(a, b, phase)`, so an in-between costs one float. The property the old
 * two-tier test was really checking — that a blend of two frames draws the
 * blend of their positions — is no longer something to be discovered inside a
 * vertex layout. It is the only thing the renderer can do.
 *
 * Two cases are not a blend, and both are still here because both are real.
 * A step with a rigid unit turning in it is a *rotation*, which is not affine
 * in the endpoints, so the positions are solved on the CPU and written to the
 * texture sampled at phase zero — still one upload, still no re-mesh. And a
 * step where the sites themselves differ is an *arrival*: the presence channel
 * is blended along with the position, so a guest that a loading series has just
 * placed ramps up from nothing over the step's own duration instead of appearing
 * between frames.
 */

export interface Playback {
  /** Draw one frame outright. False when a fetched frame is still being composed: the picture stays as it was. */
  draw(index: number): boolean;
  /**
   * Draw between two frames. Returns whether the sequence allows it.
   *
   * It refuses rather than falling back: an in-between the sequence denies is
   * one the caller should not ask for, and the step simply lands. The rules
   * live here rather than in each caller, so a driver that reaches this
   * directly — a recorder, the automation handle — cannot draw a motion the
   * data does not contain.
   */
  tween(from: number, to: number, phase: number): boolean;
  /**
   * Draw between two frames on the curve through their neighbours.
   *
   * The same refusal as `tween` and two more on top of it, each leaving the
   * caller to fall back to the chord: a step whose two frames hold different
   * sites, because an arrival is a fade and a fade has no path; and a sequence
   * of two frames, which has no neighbours to curve through and where the
   * cubic would collapse to the chord anyway.
   *
   * A molecule that turned is *not* a refusal. It is drawn as a body along the
   * same window — squad for the orientation, the cubic for its centre — so a
   * path whose guest rotates is one continuous motion rather than a smooth
   * framework around a guest that stops and restarts at every frame. See
   * `glide.ts` and the squad note at the bottom of `rigid.ts`.
   */
  glide(from: number, to: number, phase: number): boolean;
  /**
   * Forget which frames the textures hold, because their contents changed.
   *
   * A frame is uploaded once and then left bound while the phase moves, which
   * is what makes a tween a single uniform. Turning a guest rewrites the
   * sequence in place (see `poseFrames` in `state/playback.ts`), so the texture
   * still holding "frame twelve" is holding the guest where it was before the
   * hand moved, and only saying so gets it drawn again.
   */
  invalidate(): void;
  /**
   * Write the first of `frames` that no texture holds into one the picture on screen does not read, keeping the
   * rest of `frames` where they are: at most one upload a call. A loop stages its first frames this way while
   * its last play, so the cut back to the start uploads no more than any other data frame.
   */
  stage(frames: readonly number[]): void;
  /**
   * Whether the picture from `from` toward `to` (on the curve if `curve`, else the chord; `from` alone when `to`
   * is null) can be drawn now: every frame it reads that has arrived is on the card. Asks for the frames it lacks,
   * and uploads the first of them that is composed, if this present has not uploaded one yet. A frame that has not
   * arrived is left to the wait for the kernel (`state/playback-buffer.ts`). Always true for a sequence the page
   * carries. A frame composed off the page's thread goes to the card a slice a present (`Positions.trickle`) and is
   * swapped in whole; with `ahead`, the picture asked for is the next gap's, `ahead` presents away counting this
   * one, and nothing is bound: its first frame lacking is sent its share of those presents, so the step finds it
   * whole.
   */
  prepared(from: number, to: number | null, curve: boolean, ahead?: number): boolean;
  /** What this driver last drew, for a driver that replaces it to draw again (`drawStanding`). */
  standing(): Standing | null;
  /** The fetched frames this driver's textures hold, for the driver of a rebuilt scene to start from (`playbackFor`'s `previous`). */
  handOver(): HandedFrames | null;
  dispose(): void;
}

/** A fetched sequence's frames on a driver's textures, by texture: the frame, as it stood, its texels and boxes. */
export interface HandedFrames {
  stream: unknown;
  slots: ({ frame: number; key: number; data: FrameData; boxes: Float32Array | null } | null)[];
}

/** A picture a driver drew: one frame outright, or part of the way between two along the chord or the curve. */
export interface Standing {
  how: "draw" | "tween" | "glide";
  from: number;
  to: number;
  phase: number;
}

/**
 * Draw through `playback` the picture another driver last drew. A scene
 * rebuilt while a sequence plays (a cut plane places every frame again) hands
 * over a driver whose textures hold the reference frame; drawn before the
 * clock reached it, by a camera's redraw or the rebuild's own, that is the
 * band back at frame 0.
 */
export function drawStanding(playback: Playback, standing: Standing): void {
  if (standing.how === "glide" && playback.glide(standing.from, standing.to, standing.phase)) return;
  if (standing.how !== "draw" && playback.tween(standing.from, standing.to, standing.phase)) return;
  playback.draw(standing.from);
}

/**
 * The time of the display frame being made: one in every task until the next frame begins, so uploads asked by a
 * clock tick, a redraw at rest and a composed frame's arrival count against the same present.
 */
const presentTime = (): number => {
  const time = typeof document === "undefined" ? null : document.timeline?.currentTime;
  return typeof time === "number" ? time : performance.now();
};

/**
 * The in-between the settings ask for: the curve, or the chord.
 *
 * The driver itself holds no policy -- `tween` and `glide` each state what they
 * can draw and refuse what they cannot, and neither reads a setting. This is
 * where the choice between them is made, and it is one function rather than one
 * per caller because the three of them must not diverge: the clock, a hand on
 * the rail, and a recorder parked part way through a step are all drawing the
 * same instant of the same sequence, and a scrub that walked the chord while
 * playback ran the curve would be two pictures of one motion.
 *
 * `glide` refuses every case the curve does not fit -- the ends of the
 * sequence, an arrival, a rigid unit turning, a gap with no correspondence --
 * and the chord is what those fall back to.
 */
export function drawBetween(playback: Playback, from: number, to: number, phase: number, runtime: Runtime = onlyRuntime()): boolean {
  if (useScene.of(runtime).getState().settings.playbackPath === "curve" && playback.glide(from, to, phase)) return true;
  return playback.tween(from, to, phase);
}

/**
 * A place part of the way between two frames that the page holds at rest.
 *
 * A pane of a split page whose frames stand further apart on the page's
 * playhead than the page's own do spends the indices between them here: its
 * frame is `from`, and what is drawn is the in-between the clock would have
 * drawn at `phase`. Every path that lands a frame at rest lands through
 * `drawResting`, so a redraw for any other reason does not snap it back.
 */
export interface Resting {
  from: number;
  to: number;
  phase: number;
}

const drivers = paneSlot(() => ({ resting: null as Resting | null, standing: null as Playback | null }));

export function holdResting(value: Resting | null, runtime: Runtime = onlyRuntime()): void {
  drivers(runtime).resting = value;
}

/** Draw frame `index` at rest, or the in-between held from it. Says which. */
export function drawResting(playback: Playback, index: number, runtime: Runtime = onlyRuntime()): "frame" | "curve" | "held" {
  const { resting } = drivers(runtime);
  if (resting && resting.from === index) {
    if (drawBetween(playback, resting.from, resting.to, resting.phase, runtime)) return "curve";
    playback.draw(index);
    return "held";
  }
  playback.draw(index);
  return "frame";
}

/**
 * The driver the page is currently playing through, for a bridge that is not
 * React -- the same shape `currentViewerHandle` has, and for the same reason.
 */
export function currentPlayback(runtime: Runtime = onlyRuntime()): Playback | null {
  return drivers(runtime).standing;
}

/** Where the playhead stands in the picture on screen, between two frames where it is part of the way. */
export function playheadTime(runtime: Runtime = onlyRuntime()): number {
  const standing = currentPlayback(runtime)?.standing();
  if (standing) return standing.from + (standing.to - standing.from) * standing.phase;
  // In a run whose cell changes the list moves on before the frame's scene has come: the picture is still of the last.
  return (framesInScene(runtime) ? undefined : useScene.of(runtime).getState().document.selectionIndex) ?? frameIndex(runtime);
}

export function holdPlayback(playback: Playback | null, runtime: Runtime = onlyRuntime()): void {
  drivers(runtime).standing = playback;
}

/**
 * Where the atoms stand for the CPU's readers — the pick and the fog — worked
 * out only if one of them asks. The card places them itself, and at a million
 * sites a pose solved on every display frame for nobody was most of the frame.
 */
export type Pose = SitePoints | (() => SitePoints);

/** What a driver needs of the scene: the blended pass, and a frame drawn. */
export interface PlaybackScene {
  /** Set the tween's position between the two bound frames. */
  phase(value: number): void;
  /**
   * Draw on the curve through four bound frames, with these weights for
   * before, from, to and after; or, with null, go back to the tween's phase.
   */
  curve(weights: Float64Array | null): void;
  /** Whether a step is fading atoms in or out, which needs the blended pass. */
  blended(on: boolean): void;
  /** Draw, and take the coordinates now standing for the fog and the picking. */
  present(positions: Pose): void;
  /**
   * What else stands on the frames, told where the atoms about to be presented
   * are: `phase` of the way from frame `from` to frame `to`, the same frame
   * twice at rest. Said before `present`, so both are in one picture.
   */
  place?(from: number, to: number, phase: number): void;
  /**
   * Frame `frame` was written into texture `slot` (0 to 3, whichever part of
   * the picture it plays): whatever else is drawn on the frames from textures
   * of its own (the followed marks, `gl/marker-layer.ts`) writes the same
   * frame into its own texture `slot`, so the same weights draw both.
   */
  bound?(slot: 0 | 1 | 2 | 3, frame: number): void;
  /**
   * A pose solved on the CPU was written into texture `slot` and is drawn
   * alone: a companion writes the same blend of `frames` by `weights` there.
   */
  solved?(slot: number, frames: readonly number[], weights: ArrayLike<number>): void;
  /**
   * Whether the picture now drawn is a fetched frame's preview: a frame it
   * weighs has groups the stream has not delivered (`FrameStream.exact`). Said
   * when it changes, and on a driver's first draw.
   */
  previewed?(preview: boolean): void;
}

/** A single frame, drawn whole. */
const ONE = [1];

export function playbackFor(
  positions: Positions,
  sequence: Frames,
  scene: PlaybackScene,
  previous: HandedFrames | null = null,
): Playback {
  const stride = sequence.sites * 3;
  const clamp = (index: number): number =>
    Math.max(0, Math.min(sequence.count - 1, Math.trunc(index)));

  // Scratch, so a morph in flight allocates one set of position arrays rather
  // than one per animation frame.
  let still: Float32Array | undefined;
  let before: Vec3[] | undefined;
  let after: Vec3[] | undefined;
  let between: Vec3[] | undefined;
  // The flat pose for a rigid in-between. It is scratch for the same reason the
  // point lists above are: allocating `sites x 3` floats on every display frame
  // eventually makes the garbage collector part of the animation clock.
  let solved: Float32Array | undefined;
  // The curve's own pose, as the flat triples the upload wants, and its four
  // weights. Held for the life of the driver so a glide allocates nothing per
  // display frame.
  let curve: Float32Array | undefined;
  let track: Track | undefined;
  const weights = new Float64Array(4);
  // Scratch for the frames and weights a picture stands on, so a display
  // frame allocates nothing.
  const pair = [0, 0];
  const tweenWeights = [0, 0];
  const curveWeights = new Float64Array(4);
  let last: Standing | null = null;

  /**
   * What is true of one gap, worked out once instead of on every display frame.
   *
   * Between two frame boundaries this driver is called at the display rate, and
   * every one of those calls used to re-derive the same four facts about the
   * same gap: whether it may be morphed at all, whether its two frames hold the
   * same sites -- a walk of the presence mask, with two subarray views made to
   * walk -- which rigid units turned in it, and which frames curve it. None of
   * them can change while the gap does not, so they are worked out when it
   * changes and read after that.
   *
   * On a reverse pass this also stops `rigidTurns` rebuilding its reversed
   * table sixty times a second, which was the one of the four that allocated.
   */
  let gapKey = "";
  let gap = { morphs: false, same: true, turns: [] as RigidMoveDocument[], path: [0, 0] as [number, number] };
  const gapFor = (from: number, to: number) => {
    const key = `${from},${to}`;
    if (key === gapKey) return gap;
    gapKey = key;
    const morphs = stepMorphsOf(sequence, from, to);
    gap = morphs
      ? { morphs, same: sameSitesOf(sequence, from, to), turns: rigidTurnsOf(sequence, from, to), path: pathFramesOf(sequence, from, to) }
      : { morphs, same: true, turns: [], path: [from, to] };
    return gap;
  };
  // Which frame each of the four textures holds (as `held` names it), and how
  // often the texture had been written when it took it: a texture somebody
  // else wrote since (a member's slide) holds nothing this knows of. A frame
  // is written only where no texture holds it, into one the picture about to
  // be drawn does not need, so moving on one data frame writes one texture
  // (see `gl/positions.ts`).
  const keys = [-1, -1, -1, -1];
  const heldFrames = [-1, -1, -1, -1];
  const stamps = [-1, -1, -1, -1];
  /** The texture each part of the picture (a curve's before, from, to, after; a tween's from, to) is read from. */
  const parts = [0, 0, 0, 0];
  const slotWeights = new Float64Array(4);
  const SOLVED = -2;
  let blendedState = false;
  /** Whether a pose solved on the CPU was solved from frames that had all arrived. */
  let solvedExact = true;
  let saidPreview: boolean | null = null;

  const setBlended = (on: boolean): void => {
    if (on === blendedState) return;
    blendedState = on;
    scene.blended(on);
  };

  // A fetched frame changes as its pieces arrive, so what a texture holds is
  // named by the frame and by how much of it had arrived when it was written.
  const stream = sequence.stream;
  const held = (frame: number): number => (stream ? frame * 1e12 + stream.version(frame) : frame);
  const holding = (slot: number): number => (positions.written[slot] === stamps[slot] ? keys[slot] : -1);

  /** How many of `parts` the last picture read, and the frame it stood nearest. */
  let standing = { count: 0, near: 0 };
  /** A texture none of the first `count` parts is read from, nor any holding a frame in `keep` as it stands: one holding nothing, else the frame farthest from `near`. */
  const spare = (count: number, near: number, keep: readonly number[] = []): number => {
    let chosen = -1;
    let distance = -1;
    for (let slot = 0; slot < 4; slot += 1) {
      let used = false;
      for (let part = 0; part < count; part += 1) if (parts[part] === slot) used = true;
      for (const frame of keep) if (holding(slot) >= 0 && holding(slot) === held(frame)) used = true;
      if (used) continue;
      // A texture holding nothing, or a fetched frame as it stood before more of it arrived, is the first to go.
      const current = holding(slot) >= 0 && heldFrames[slot] >= 0 && holding(slot) === held(heldFrames[slot]);
      const far = current ? Math.abs(heldFrames[slot] - near) : Infinity;
      if (far > distance) {
        distance = far;
        chosen = slot;
      }
    }
    return chosen;
  };

  /**
   * At most one frame composed off the page's thread is uploaded a present. It is taken when it is ready and not
   * before; one the clock needs and cannot have yet holds the playhead (`prepared`), so a late present never brings
   * four new frames at once, each composed on the page's thread, as it used to. A small run's frames are composed
   * on the page's thread in under a tenth of a present, and a seek draws its frame in the next.
   */
  let boundAt = -1;
  const mayBind = (): boolean => !stream?.offThread || presentTime() !== boundAt;
  /** A frame composed off the page's thread reaches the card a slice a present and is swapped in whole. */
  const staging = stream?.offThread ? stagingFor(positions, stream, held, (frame) => slotOf(frame), presentTime) : null;
  const isStaged = (frame: number): boolean => staging?.whole(frame) ?? false;
  const trickle = (frames: readonly number[], presents = 1): void => staging?.trickle(frames, presents);
  const write = (slot: number, frame: number): boolean => {
    if (stream) {
      if (!mayBind()) return false;
      if (staging?.finish(frame)) {
        boundAt = presentTime();
        recordBound(frame, stream.exact(frame));
        staging.swapIn(slot);
      } else {
        if (staging?.worked()) return false;
        const taken = stream.take(frame);
        if (!taken) return false;
        staging?.work();
        boundAt = presentTime();
        recordBound(frame, stream.exact(frame));
        const letGo = positions.adopt(slot, taken.data, taken.boxes);
        if (letGo) stream.recycle(letGo);
      }
    } else {
      recordBound(frame, true);
      positions.put(slot, sequence.frame(frame), 0, framePresenceOf(sequence, frame));
    }
    keys[slot] = held(frame);
    heldFrames[slot] = frame;
    stamps[slot] = positions.written[slot];
    scene.bound?.(slot as 0 | 1 | 2 | 3, frame);
    return true;
  };

  /** The texture holding `frame` as it stands, or -1. */
  const slotOf = (frame: number): number => {
    const key = held(frame);
    for (let slot = 0; slot < 4; slot += 1) if (holding(slot) === key) return slot;
    return -1;
  };

  /**
   * The first `count` of `frames`, most urgent first: the frame left, the one landed on, then the curve's, the one
   * past the landing last, so what is asked for after them runs on toward `way`.
   */
  const urgent = (frames: readonly number[], count: number, way: number): number[] =>
    count < 4 ? frames.slice(0, count) : way >= 0 ? [frames[1], frames[2], frames[0], frames[3]] : [frames[2], frames[1], frames[3], frames[0]];

  /**
   * Stand the first `count` of `frames` on the card, each part's texture into `parts`, writing only what none
   * holds. False if a part could not be written yet: a fetched frame still being composed, or a second upload
   * in one present. A curve's four frames are in the sequence's order whichever `way` it is played.
   */
  const stand = (frames: readonly number[], count: number, way = frames[count > 1 ? 1 : 0] - frames[0]): boolean => {
    const target = count < 4 ? frames[count - 1] : way >= 0 ? frames[2] : frames[1];
    stream?.aim(target, way);
    standing = { count, near: frames[count > 2 ? 1 : 0] };
    for (let part = 0; part < count; part += 1) parts[part] = slotOf(frames[part]);
    if (stream) stream.prepare(urgent(frames, count, way), way);
    let complete = true;
    for (let part = 0; part < count; part += 1) {
      if (parts[part] >= 0) continue;
      const slot = spare(count, frames[count > 2 ? 1 : 0]);
      if (slot < 0 || !write(slot, frames[part])) {
        complete = false;
        continue;
      }
      parts[part] = slot;
      // The same frame twice (a still frame drawn as a pair) is one texture.
      for (let later = part + 1; later < count; later += 1) if (frames[later] === frames[part]) parts[later] = slot;
    }
    return complete;
  };

  /** Draw with each part weighted as given, read from the texture it stands in. */
  const weigh = (count: number, partWeights: ArrayLike<number>, phase: number): void => {
    slotWeights.fill(0);
    for (let part = 0; part < count; part += 1) slotWeights[parts[part]] += partWeights[part];
    positions.weigh(slotWeights);
    scene.phase(phase);
    scene.curve(slotWeights);
    let preview = false;
    for (let slot = 0; stream && slot < 4; slot += 1) {
      if (slotWeights[slot] > 0 && !(heldFrames[slot] < 0 ? solvedExact : stream.exact(heldFrames[slot]))) preview = true;
    }
    if (preview === saidPreview) return;
    saidPreview = preview;
    scene.previewed?.(preview);
  };

  /** A pose solved on the CPU, written into a texture neither `keep` frame is in, and drawn alone. */
  const standSolved = (pose: ArrayLike<number>, present: Uint8Array | null, keep: readonly number[]): number => {
    for (let part = 0; part < keep.length; part += 1) {
      parts[part] = -1;
      for (let slot = 0; slot < 4; slot += 1) if (holding(slot) === held(keep[part])) parts[part] = slot;
    }
    const slot = spare(keep.length, keep[0]);
    solvedExact = keep.every((frame) => stream?.exact(frame) ?? true);
    positions.put(slot, pose, 0, present);
    keys[slot] = SOLVED;
    heldFrames[slot] = -1;
    stamps[slot] = positions.written[slot];
    parts[0] = slot;
    weigh(1, ONE, 0);
    return slot;
  };

  // A scene rebuilt while a fetched sequence plays starts from the frames the last driver's textures held, as they
  // are: composing them again off the page's thread would leave the new scene at the first frame meanwhile.
  if (stream && previous?.stream === stream) {
    previous.slots.forEach((handed, slot) => {
      if (!handed || handed.key !== held(handed.frame)) return;
      const letGo = positions.adopt(slot, handed.data, handed.boxes ?? undefined);
      if (letGo) stream.recycle(letGo);
      keys[slot] = handed.key;
      heldFrames[slot] = handed.frame;
      stamps[slot] = positions.written[slot];
      scene.bound?.(slot as 0 | 1 | 2 | 3, handed.frame);
    });
  }

  return {
    draw(index: number): boolean {
      const frame = clamp(index);
      pair[0] = frame;
      if (!stand(pair, 1)) return false;
      weigh(1, ONE, 0);
      setBlended(false);
      scene.place?.(frame, frame, 0);
      last = { how: "draw", from: frame, to: frame, phase: 0 };
      scene.present(() => {
        if (!stream) return pointsIn(sequence.frame(frame));
        // Copied: a fetched frame's coordinates are lent until the next is read.
        still ??= new Float32Array(stride);
        still.set(sequence.frame(frame));
        return pointsIn(still);
      });
      return true;
    },

    tween(from: number, to: number, phase: number): boolean {
      // A step whose correspondence was never found has nothing to slide, a
      // jump over more than one gap would draw a straight line through frames
      // the sequence says are not on it, and the wrap from the last frame back
      // to the first is not a step the data contains at all.
      const facts = from === to ? null : gapFor(from, to);
      if (facts && !facts.morphs) return false;

      // A molecule that turned is interpolated as a body. The endpoints are
      // left to the plain path whatever the step holds: at nothing and at one
      // the turned pose *is* the frame, so there is no reason to solve for a
      // frame the textures can carry outright.
      if (from !== to && phase > 0 && phase < 1) {
        const { turns, same } = facts!;
        if (turns.length && same) {
          before = frameCoordinatesOf(sequence, from, before);
          after = frameCoordinatesOf(sequence, to, after);
          between = morphedCoordinates(before, after, phase, turns, between);
          solved ??= new Float32Array(stride);
          flattenInto(between, solved);
          pair[0] = from;
          pair[1] = to;
          // Into a texture neither endpoint is in, so both are still there
          // for the ordinary step after this one.
          const slot = standSolved(solved, framePresenceOf(sequence, to), pair);
          scene.solved?.(slot, [from, to], [1 - phase, phase]);
          setBlended(false);
          scene.place?.(from, to, phase);
          last = { how: "tween", from, to, phase };
          scene.present(between);
          return true;
        }
      }

      // An atom a frame does not hold is *parked* by the writer at the
      // reference pose rather than left at the origin (see
      // `viewer/trajectory.py`), so a guest fading in grows where it belongs
      // instead of flying in from the middle of the cell. Nothing here has to
      // arrange that; it would only have to be undone.
      const first = clamp(from);
      const second = clamp(to);
      pair[0] = first;
      pair[1] = second;
      if (!stand(pair, 2)) return false;
      tweenWeights[0] = 1 - phase;
      tweenWeights[1] = phase;
      weigh(2, tweenWeights, phase);
      // Only a step that actually changes which atoms exist needs the blended
      // pass, and it is given up the moment the step lands: an opaque group
      // left blended is a group whose sticks show through its spheres.
      setBlended(Boolean(facts) && !facts!.same && phase > 0 && phase < 1);
      scene.place?.(first, second, phase);
      last = { how: "tween", from, to, phase };
      scene.present(() => (between = blendInto(sequence, from, to, phase, between)));
      return true;
    },

    glide(from: number, to: number, phase: number): boolean {
      if (from === to) return false;
      if (Math.min(from, to) < 0 || Math.max(from, to) >= sequence.count) return false;
      const { morphs, same } = gapFor(from, to);
      if (!morphs || !same) return false;

      // Taken in the sequence's own direction whichever way it is being played.
      // Every rotation Python ships is stated from one frame to the next, and
      // the curve composes three of them; reading the window backwards would
      // mean inverting each one and is a chance to get a sign wrong for no
      // gain, since a cubic is the same curve read from either end.
      const forward = to > from;
      const first = forward ? from : to;
      const second = forward ? to : from;
      const along = forward ? phase : 1 - phase;
      const [before, after] = pathFramesOf(sequence, first, second);
      // Both neighbours standing in for the gap's own ends is the two-frame
      // sequence, where the cubic collapses to the chord and squad to a slerp
      // -- which is what the tween already draws, for one uniform rather than a
      // solved pose and an upload.
      if (before === first && after === second) return false;

      track ??= { frame: (index) => sequence.frame(index), sites: sequence.sites };
      const window: [number, number, number, number] = [before, first, second, after];
      const turning = forwardTurnsOf(sequence, first);
      // Nothing turned as a body across this gap, so every site is on the
      // plain curve, and the card draws the curve itself from the four frames:
      // each is uploaded once, when the playhead first needs it, and a display
      // frame between two data frames is four weights.
      if (!turning.length) {
        if (!stand(window, 4, forward ? 1 : -1)) return false;
        pathWeights(along, curveWeights);
        weigh(4, curveWeights, phase);
        setBlended(false);
        scene.place?.(from, to, phase);
        last = { how: "glide", from, to, phase };
        scene.present(() => {
          curve ??= new Float32Array(stride);
          return (between = glideInto(track!, window, along, between ?? [], curve, weights));
        });
        return true;
      }

      curve ??= new Float32Array(stride);
      between = glideInto(track, window, along, between ?? [], curve, weights);
      // Then the molecules, over the sites the curve has just written. A unit
      // that turned is a body and not a set of points, so its atoms are drawn
      // by a rotation about a travelling centre; everything else keeps what the
      // line above gave it.
      glideUnitsInto(track, window, along, {
        at: turning,
        before: forwardTurnsOf(sequence, first - 1),
        after: forwardTurnsOf(sequence, second),
      }, between, curve, weights);
      pair[0] = first;
      pair[1] = second;
      const slot = standSolved(curve, framePresenceOf(sequence, second), pair);
      scene.solved?.(slot, window, weights);
      setBlended(false);
      scene.place?.(from, to, phase);
      last = { how: "glide", from, to, phase };
      scene.present(between);
      return true;
    },

    invalidate(): void {
      // A fetched frame's texture is named by how much of it had arrived, so it is written again when that
      // changes; forgetting it would compose every bound frame again.
      if (!stream) keys.fill(-1);
    },

    prepared(from: number, to: number | null, curve: boolean, ahead?: number): boolean {
      if (!stream) return true;
      const frames: number[] = [clamp(from)];
      if (to !== null && gapFor(clamp(from), clamp(to)).morphs) {
        frames.push(clamp(to));
        if (curve && gapFor(clamp(from), clamp(to)).same) {
          const [first, second] = to > from ? [from, to] : [to, from];
          const [before, after] = pathFramesOf(sequence, first, second);
          if (before !== first || after !== second) frames.push(...(to > from ? [before, after] : [after, before]));
        }
      }
      if (ahead !== undefined) {
        trickle(frames, ahead);
        return frames.every((frame) => slotOf(frame) >= 0);
      }
      stream.prepare(frames, (to ?? from) - from);
      // The one upload this present may have goes to the first frame it lacks that is composed, into a texture
      // holding none of these frames, and none the picture on screen reads where one is left: the picture is drawn
      // from these frames next, or stays as it is. Asked for the gap under the playhead and then for the next one
      // in the same present, two lists that each took the other's last texture undid each other at every present:
      // at the loop's seam, frame 63 on screen and 0, 1 and 2 wanted next, the playhead stood for good.
      // A frame still arriving from the kernel is not asked for here: playing waits for it, under the spinner.
      const missing = [...new Set(frames)].filter((frame) => slotOf(frame) < 0 && stream.exact(frame));
      trickle(missing);
      const first = missing.find((frame) => (staging ? isStaged(frame) : stream.ready(frame)));
      if (first !== undefined && mayBind()) {
        const apart = spare(standing.count, frames[0], frames);
        const slot = apart >= 0 ? apart : spare(0, frames[0], frames);
        if (slot >= 0 && write(slot, first)) missing.splice(missing.indexOf(first), 1);
      }
      return missing.length === 0;
    },

    stage(frames: readonly number[]): void {
      for (const index of frames) {
        const frame = clamp(index);
        if (stream && !stream.exact(frame)) return;
        if (slotOf(frame) >= 0) continue;
        trickle([frame]);
        const slot = spare(standing.count, standing.near, frames);
        if (slot >= 0 && (!staging || isStaged(frame))) write(slot, frame);
        return;
      }
    },

    standing: () => last,

    handOver() {
      if (!stream) return null;
      return {
        stream,
        slots: [0, 1, 2, 3].map((slot) => (holding(slot) >= 0 && heldFrames[slot] >= 0
          ? { frame: heldFrames[slot], key: keys[slot], data: positions.frameOf(slot), boxes: positions.boxes[slot] }
          : null)),
      };
    },

    dispose(): void {
      still = undefined;
      before = undefined;
      after = undefined;
      between = undefined;
      solved = undefined;
      curve = undefined;
      track = undefined;
    },
  };
}

export { driveFrames } from "./drive-frames";
export { companionOf } from "./playback-companion";
