import type { Settings } from "../types";

/**
 * A loop played as passes (`spec/rendering/pass-loop.md`): each pass fades the guests and the cavity display in on
 * the first frame, rests there, glides to the last frame, holds it, fades out, and the next pass begins with the next
 * settings of `cycle` applied while nothing of it is visible. Python writes it as `frames.loop` from `loop_rest=`,
 * `loop_fade=`, `loop_ease=` and `loop_cycle=`; every time is in seconds.
 */
export interface LoopDocument {
  /** Seconds held on the first frame and on the last frame of each pass. */
  rest: [number, number];
  /** Seconds the guests and the cavity display take to fade in at a pass's start and out at its end. */
  fade: number;
  /** Whether the frames are crossed as one glide eased at both ends, rather than at the constant rate. */
  ease: boolean;
  /** Settings applied one a pass, in turn, while the pass before has faded out. */
  cycle: Partial<Settings>[];
}

export type PassStage = "in" | "rest" | "glide" | "hold" | "out";

/** Where a pass stands at a moment of it. */
export interface PassPoint {
  stage: PassStage;
  /** The playhead as a real number: whole at a frame, part of the way between two inside the glide. */
  position: number;
  /** How far in the guests and the cavity display are, 0 gone, 1 whole. */
  fade: number;
}

/** The lengths of one pass's stages, in milliseconds, for `count` frames at `fps`. */
export interface PassTimes {
  in: number;
  rest: number;
  glide: number;
  hold: number;
  out: number;
  total: number;
}

/** What a pass loop plays under reduced motion: no fade, no ease; the rests and the cycle are content, and stay. */
export function stillLoop(loop: LoopDocument): LoopDocument {
  return { ...loop, fade: 0, ease: false };
}

/** The glide spends as long as the frames take at the constant rate: `count - 1` intervals at `fps`. */
export function passTimes(loop: LoopDocument, count: number, fps: number): PassTimes {
  const fade = Math.max(0, loop.fade) * 1000;
  const rest = Math.max(0, loop.rest[0]) * 1000;
  const hold = Math.max(0, loop.rest[1]) * 1000;
  const glide = (Math.max(0, count - 1) * 1000) / Math.max(0.001, fps);
  return { in: fade, rest, glide, hold, out: fade, total: fade + rest + glide + hold + fade };
}

/** The share of the glide the playhead has covered at `share` of its time: smoothstep when eased, else itself. */
function glided(share: number, ease: boolean): number {
  const t = Math.max(0, Math.min(1, share));
  return ease ? t * t * (3 - 2 * t) : t;
}

/** The share of the glide's time at which it has covered `covered`: smoothstep's inverse, by bisection. */
function glideTimeFor(covered: number, ease: boolean): number {
  const target = Math.max(0, Math.min(1, covered));
  if (!ease) return target;
  let low = 0;
  let high = 1;
  for (let round = 0; round < 40; round += 1) {
    const middle = (low + high) / 2;
    if (glided(middle, true) < target) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** Where a pass stands `elapsed` ms after it began. `elapsed` past the pass's end stands at its end. */
export function passAt(loop: LoopDocument, count: number, fps: number, elapsed: number): PassPoint {
  const times = passTimes(loop, count, fps);
  const last = Math.max(0, count - 1);
  let at = Math.max(0, elapsed);
  if (at < times.in) return { stage: "in", position: 0, fade: at / times.in };
  at -= times.in;
  if (at < times.rest) return { stage: "rest", position: 0, fade: 1 };
  at -= times.rest;
  if (at < times.glide) return { stage: "glide", position: last * glided(at / times.glide, loop.ease), fade: 1 };
  at -= times.glide;
  if (at < times.hold) return { stage: "hold", position: last, fade: 1 };
  at -= times.hold;
  if (times.out > 0) return { stage: "out", position: last, fade: Math.max(0, 1 - at / times.out) };
  return { stage: "hold", position: last, fade: 1 };
}

/**
 * The moment of a pass at which the playhead stands on frame `index`, for a play pressed from wherever the hand left
 * it: the first frame starts the pass from its fade, the last starts its hold, and any other is met inside the glide.
 */
export function passElapsedAt(loop: LoopDocument, count: number, fps: number, index: number): number {
  const times = passTimes(loop, count, fps);
  const last = Math.max(0, count - 1);
  if (index <= 0 || last === 0) return 0;
  if (index >= last) return times.in + times.rest + times.glide;
  return times.in + times.rest + times.glide * glideTimeFor(index / last, loop.ease);
}

/** The settings pass `pass` applies, or none when the loop cycles nothing. */
export function cycleFor(loop: LoopDocument, pass: number): Partial<Settings> | null {
  if (!loop.cycle.length) return null;
  const at = ((pass % loop.cycle.length) + loop.cycle.length) % loop.cycle.length;
  return loop.cycle[at];
}
