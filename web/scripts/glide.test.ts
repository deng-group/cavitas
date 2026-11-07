/**
 * A played sequence's curve, and the four properties that make it admissible.
 *
 * The curve is there because the chord is not neutral for a sampled motion: it
 * draws a corner at every frame, which is an infinite acceleration the data
 * does not contain. What it may not do is invent a position, so the claims
 * below are the ones that bound it rather than the ones that describe it.
 *
 * 1. **Every frame is passed through exactly.** At a frame boundary the picture
 *    is that frame and nothing blended into it.
 * 2. **The weights sum to one at every phase**, so the curve does not move when
 *    the origin does, and a site's presence rides the same weights unchanged.
 * 3. **Uniform motion and constant acceleration are reproduced exactly.** The
 *    tangent is the central difference, which is exact for a quadratic, so the
 *    scheme reproduces every polynomial path up to degree two and is third
 *    order on anything above it. A sequence of a body moving at a constant
 *    velocity is drawn on the chord to the last bit, and every departure from
 *    the chord is curvature the frames themselves state.
 * 4. **The excursion at a turning point is the documented 12.5 %**, and not
 *    more -- the one case where the curve leaves the box of the two frames it
 *    is between, and the case the straight line reads as a dead stop.
 */

import { check } from "./harness";
import { glideInto, pathWeights } from "../src/viewer/glide";

const weights = new Float64Array(4);

function at(phase: number): number[] {
  return [...pathWeights(phase, weights)];
}

/** One site, four frames, on one axis: the track the driver would hold. */
function track(values: number[]) {
  const positions = new Float32Array(values.length * 3);
  values.forEach((value, frame) => {
    positions[frame * 3] = value;
  });
  return { frame: (index: number) => positions.subarray(index * 1 * 3, (index + 1) * 1 * 3), sites: 1 };
}

function walk(values: number[], steps: number): number[] {
  const points: [number, number, number][] = [];
  const flat = new Float32Array(3);
  const out: number[] = [];
  for (let step = 0; step <= steps; step += 1) {
    glideInto(track(values), [0, 1, 2, 3], step / steps, points, flat, weights);
    out.push(points[0][0]);
  }
  return out;
}

// --- 1. the frames themselves ------------------------------------------------

check("at the start the curve is the frame it leaves", at(0).join() === [0, 1, 0, 0].join());
check("at the end it is the frame it lands on", at(1).join() === [0, 0, 1, 0].join());

const landed = walk([3, 7, 11, 13], 4);
check("a frame boundary draws that frame exactly", Math.abs(landed[0] - 7) < 1e-6 && Math.abs(landed[4] - 11) < 1e-6,
  `${landed[0]} and ${landed[4]}`);

// --- 2. the weights ----------------------------------------------------------

const sums = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map((phase) =>
  Math.abs(at(phase).reduce((total, weight) => total + weight, 0) - 1),
);
check("the four weights sum to one at every phase", Math.max(...sums) < 1e-12, String(Math.max(...sums)));

// --- 3. what it does not invent ---------------------------------------------

/** Constant acceleration in the frame index, sampled at four frames. */
const FALLING = (n: number): number => 2 - 0.4 * n + 0.3 * n * n;
const fallWalk = walk([0, 1, 2, 3].map(FALLING), 8);
const fallError = fallWalk.map((value, step) => Math.abs(value - FALLING(1 + step / 8)));
check("constant acceleration is drawn exactly, because the tangent is the central difference",
  Math.max(...fallError) < 1e-5, String(Math.max(...fallError)));

// Degree three is where exactness stops and third-order accuracy begins. The
// number is recorded rather than asserted tightly, so nobody reads claim 3 as
// saying more than it says.
const CUBIC = (n: number): number => 2 - 0.4 * n + 0.3 * n * n - 0.07 * n * n * n;
const cubicWalk = walk([0, 1, 2, 3].map(CUBIC), 8);
const cubicError = cubicWalk.map((value, step) => Math.abs(value - CUBIC(1 + step / 8)));
check("a path with constant jerk is approximated rather than reproduced, and stays within a hundredth",
  Math.max(...cubicError) < 1e-2, String(Math.max(...cubicError)));

const straight = walk([0, 1, 2, 3], 8);
const chordError = straight.map((value, step) => Math.abs(value - (1 + step / 8)));
check("a straight, evenly sampled motion is drawn straight", Math.max(...chordError) < 1e-6,
  String(Math.max(...chordError)));

// --- 4. the turning point, which is the one excursion ------------------------

const turn = walk([0, 1, 1, 0], 64);
const peak = Math.max(...turn);
check("a turning point between two samples reaches 1.125 and no further",
  Math.abs(peak - 1.125) < 1e-3, String(peak));
check("the straight line would have drawn that atom standing still",
  Math.abs(turn[0] - 1) < 1e-6 && Math.abs(turn[64] - 1) < 1e-6);

// --- what it costs -----------------------------------------------------------

const scratch: [number, number, number][] = [];
const buffer = new Float32Array(3);
const one = track([0, 1, 1, 0]);
glideInto(one, [0, 1, 2, 3], 0.5, scratch, buffer, weights);
const first = scratch[0];
glideInto(one, [0, 1, 2, 3], 0.25, scratch, buffer, weights);
check("a glide in flight allocates nothing per display frame", scratch[0] === first);
