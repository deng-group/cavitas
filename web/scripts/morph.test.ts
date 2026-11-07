/**
 * The arithmetic a morph is correct by, checked without a renderer.
 *
 * Three of the four invariants are pure functions of two frames and a phase,
 * so they are settled here and the browser is left to answer only the fourth --
 * whether a blended vertex buffer draws the pixels a rebuild at the blended
 * positions would. See `morph.pixels.test.mjs` for that one.
 */

import { check } from "./harness";
import { blend, ease } from "../src/viewer/blend";

const first = Float32Array.from([0, 0, 0, 1, 2, 3, -4, 5, 6]);
const second = Float32Array.from([10, 10, 10, 3, 2, 1, 4, -5, -6]);
const into = new Float32Array(first.length);

// 1. Endpoints. A tween that leaves residue is one that plays differently the
// second time round, which is the failure nobody would think to look for.
blend(into, first, second, 0);
check("phase zero is the frame it left", into.every((value, at) => value === first[at]));
blend(into, first, second, 1);
check("phase one is the frame it lands on", into.every((value, at) => value === second[at]));

// 2. Affineness, in the arithmetic. The renderer half is the pixel test.
blend(into, first, second, 0.25);
const expected = first.map((value, at) => value + (second[at] - value) * 0.25);
check(
  "a quarter of the way is a quarter of the way",
  into.every((value, at) => Math.abs(value - expected[at]) < 1e-6),
);

// 3. Boundedness. No atom may leave the segment between its endpoints at any
// phase -- which is what rules out every easing curve that overshoots.
let strayed = false;
for (let step = 0; step <= 100; step += 1) {
  blend(into, first, second, step / 100);
  for (let at = 0; at < into.length; at += 1) {
    const low = Math.min(first[at], second[at]) - 1e-6;
    const high = Math.max(first[at], second[at]) + 1e-6;
    if (into[at] < low || into[at] > high) strayed = true;
  }
}
check("no value ever leaves the segment between its endpoints", !strayed);

// 4. Symmetry. Blending forwards at t and backwards at 1-t is the same picture,
// so a step reached from either side looks the same -- the determinism the
// browser test asserts in pixels.
const forward = new Float32Array(first.length);
const backward = new Float32Array(first.length);
blend(forward, first, second, 0.7);
blend(backward, second, first, 0.3);
check(
  "a step reached from either side is the same picture",
  forward.every((value, at) => Math.abs(value - backward[at]) < 1e-5),
);

// 5. It allocates nothing per call, which is the property that makes it free.
const before = new Float32Array(first.length);
blend(before, first, second, 0.5);
const same = before;
blend(same, first, second, 0.5);
check("it writes into the buffer it was given", same === before);

// 6. The ease. It must land exactly, leave exactly, rise monotonically and
// never overshoot -- an atom drawn past its endpoint is drawn where neither
// frame puts it, which is the one thing this transition may not do.
check("the ease leaves at nothing and lands at one", ease(0) === 0 && ease(1) === 1);
let monotone = true;
let overshot = false;
let previous = -1;
for (let step = 0; step <= 200; step += 1) {
  const value = ease(step / 200);
  if (value < previous - 1e-12) monotone = false;
  if (value < 0 || value > 1) overshot = true;
  previous = value;
}
check("the ease only ever moves forward", monotone);
check("the ease never overshoots either endpoint", !overshot);
// This used to assert `ease(0.5) > 0.5` -- that the curve was quick to leave
// and slow to land. That is the right shape for a control answering a click and
// the wrong one here: an ease-out is the curve for an object *entering* the
// screen, and in a morph both structures are already on it. So the property
// asserted is the opposite one, and it is exact rather than approximate,
// because smoothstep is exactly half way at half time by construction.
check("the ease is symmetric, because neither structure is arriving", Math.abs(ease(0.5) - 0.5) < 1e-12);

// The curve is `3t^2 - 2t^3`, whose derivative `6t(1 - t)` is non-negative on
// [0, 1]. Sampling the shape pins which curve this is, so a later swap for
// another "symmetric ease" is a decision rather than an accident.
check(
  "the ease is smoothstep and not merely something symmetric",
  [0.25, 0.5, 0.75].every((t) => Math.abs(ease(t) - t * t * (3 - 2 * t)) < 1e-12),
);

