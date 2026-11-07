/**
 * A molecule that turns is drawn turning, and keeps its own shape while it does.
 *
 * Python fits a rotation for every rigid unit that turns between two frames and
 * ships it in the page. Nothing read it: `rigidMoves` was decoded into the
 * frame store and had no consumer at all, so every atom was interpolated on a
 * straight line. A straight line between two positions of a turning molecule is
 * a chord, and a chord cuts inside the arc -- a CO2 oxygen 1.16 A from its
 * carbon loses 0.040 A of that at thirty degrees, 0.34 A at ninety, and **the
 * whole 1.16 A at a half turn**, where the molecule passes through its own
 * centroid and is, for one frame, a picture of nothing.
 *
 * So the property worth asserting is not "it looks like an arc". It is that
 * **no intra-unit distance changes at any phase**: a rigid body that conserves
 * every internal distance has not deformed, and that is the whole claim a rigid
 * interpolation makes. It is checked at twenty-one phases rather than the five
 * the acceptance asks for, with a half turn in the fixture, because the half
 * turn is the case the chord destroys completely.
 */

import { check } from "./harness";
import { morphedCoordinates, turnBy, turnPoint } from "../src/viewer/rigid";

// --- the fixture, built by actually turning a molecule -----------------------

/** `(w, x, y, z)` with `w >= 0`, which is the form Python ships. */
function quaternion(axis, degrees) {
  const half = (degrees * Math.PI) / 360;
  const length = Math.hypot(...axis);
  const scale = Math.sin(half) / length;
  const value = [Math.cos(half), axis[0] * scale, axis[1] * scale, axis[2] * scale];
  return value[0] >= 0 ? value : value.map((part) => -part);
}

function rotated(quat, point) {
  return turnPoint(quat, point, [0, 0, 0]);
}

/** A linear CO2, centred on its carbon, lying along x. */
const CARBON_DIOXIDE = [
  [-1.16, 0, 0],
  [0, 0, 0],
  [1.16, 0, 0],
];

/**
 * One unit turned by `degrees` about `axis` and moved to `end`, as the two
 * frames plus the move Python would have fitted between them.
 */
function step(shape, axis, degrees, end, { sites = null, others = [] } = {}) {
  const turn = quaternion(axis, degrees);
  const centre = shape
    .reduce((total, point) => point.map((value, at) => total[at] + value), [0, 0, 0])
    .map((value) => value / shape.length);
  const from = shape.map((point) => point.slice());
  const to = shape.map((point) => {
    const spun = rotated(turn, point.map((value, at) => value - centre[at]));
    return spun.map((value, at) => value + end[at]);
  });
  const index = sites ?? shape.map((_, at) => at);
  return {
    from: [...from, ...others.map(([start]) => start)],
    to: [...to, ...others.map(([, finish]) => finish)],
    move: { sites: index, quaternion: turn, start: centre, end },
  };
}

const PHASES = Array.from({ length: 21 }, (_, at) => at / 20);

/** Every pairwise distance inside one unit, at one phase. */
function spans(points, sites) {
  const out = [];
  for (let one = 0; one < sites.length; one += 1) {
    for (let two = one + 1; two < sites.length; two += 1) {
      const here = points[sites[one]];
      const there = points[sites[two]];
      out.push(Math.hypot(here[0] - there[0], here[1] - there[1], here[2] - there[2]));
    }
  }
  return out;
}

// --- 1. rigidity, which is the acceptance ------------------------------------

for (const [name, degrees] of [
  ["thirty degrees", 30],
  ["ninety degrees", 90],
  ["a half turn", 180],
  ["a turn of almost nothing", 5],
]) {
  const { from, to, move } = step(CARBON_DIOXIDE, [0, 0, 1], degrees, [4, 1, -2]);
  const truth = spans(from, move.sites);
  let worst = 0;
  for (const phase of PHASES) {
    const at = morphedCoordinates(from, to, phase, [move]);
    spans(at, move.sites).forEach((span, index) => {
      worst = Math.max(worst, Math.abs(span - truth[index]));
    });
  }
  check(
    `every distance inside the unit survives ${name}`,
    worst < 1e-6,
    `worst ${worst.toExponential(2)} A over ${PHASES.length} phases`,
  );
}

// The failure this exists to prevent, stated as a measurement: with no rigid
// table the same half turn collapses the molecule onto a point at the midpoint.
{
  const { from, to, move } = step(CARBON_DIOXIDE, [0, 0, 1], 180, [4, 1, -2]);
  const straight = morphedCoordinates(from, to, 0.5, []);
  const collapsed = spans(straight, move.sites)[0];
  check(
    "the straight line this replaces really does collapse a half turn",
    collapsed < 1e-9,
    `C-O span at the midpoint: ${collapsed.toExponential(2)} A against 1.16`,
  );
}

// --- 2. endpoints ------------------------------------------------------------

{
  const { from, to, move } = step(CARBON_DIOXIDE, [0.3, 1, 0.2], 120, [1, 2, 3]);
  const start = morphedCoordinates(from, to, 0, [move]);
  const finish = morphedCoordinates(from, to, 1, [move]);
  const apart = (one, two) =>
    Math.max(...one.map((point, at) => Math.max(...point.map((value, k) => Math.abs(value - two[at][k])))));
  check("phase zero is the frame it left", apart(start, from) < 1e-12, apart(start, from).toExponential(2));
  // A perfect fit lands exactly. Python drops any unit whose Kabsch residual is
  // over 0.05 A, so a real one lands within that -- but the endpoints of a
  // *fitted* move are the frames themselves, and the caller draws those rather
  // than asking for phase 1.
  check("phase one is the frame it lands on", apart(finish, to) < 1e-12, apart(finish, to).toExponential(2));
}

// --- 3. the turn is slerped, not eased into ----------------------------------

{
  // Half the phase is half the angle: that is what constant angular velocity
  // means, and it is what makes the path an exact circular arc rather than
  // something that merely ends in the right place.
  const full = quaternion([0, 0, 1], 120);
  const half = turnBy(full, 0.5);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(half[0])));
  check(
    "half the phase is half the turn",
    Math.abs((angle * 180) / Math.PI - 60) < 1e-9,
    `${((angle * 180) / Math.PI).toFixed(6)} degrees`,
  );

  const quarter = turnBy(full, 0.25);
  const quarterAngle = 2 * Math.acos(Math.min(1, Math.abs(quarter[0])));
  check(
    "and a quarter of the phase is a quarter of the turn",
    Math.abs((quarterAngle * 180) / Math.PI - 30) < 1e-9,
  );

  check(
    "no phase leaves the unit quaternion",
    PHASES.every((phase) => Math.abs(Math.hypot(...turnBy(full, phase)) - 1) < 1e-12),
  );
}

// --- 4. the arc is an arc, which is the point of the exercise ----------------

{
  const { from, to, move } = step(CARBON_DIOXIDE, [0, 0, 1], 180, [0, 0, 0]);
  let closest = Infinity;
  for (const phase of PHASES) {
    const at = morphedCoordinates(from, to, phase, [move]);
    closest = Math.min(closest, Math.hypot(...at[0].map((value, k) => value - at[1][k])));
  }
  check(
    "a turning atom keeps its distance from the centre rather than cutting across",
    Math.abs(closest - 1.16) < 1e-6,
    `closest approach ${closest.toFixed(9)} A`,
  );
}

// --- 5. everything the table does not name is left on its straight line ------

{
  // A framework atom, and a second molecule Python did not ship a move for --
  // because it deformed, because it barely turned, or because only one frame
  // holds it. Both must be exactly where a plain blend puts them.
  const others = [
    [[9, 9, 9], [9, 9, 9]],
    [[0, 5, 0], [2, 7, -1]],
  ];
  const { from, to, move } = step(CARBON_DIOXIDE, [0, 1, 0], 90, [3, 0, 0], { others });
  const at = morphedCoordinates(from, to, 0.3, [move]);
  const straight = morphedCoordinates(from, to, 0.3, []);
  const loose = [3, 4];
  check(
    "a site outside every unit is interpolated straight",
    loose.every((site) => at[site].every((value, k) => Math.abs(value - straight[site][k]) < 1e-12)),
  );
  check(
    "a site inside a unit is not",
    move.sites.some((site) => at[site].some((value, k) => Math.abs(value - straight[site][k]) > 1e-3)),
  );
  check(
    "a unit with no move of its own does not stop the ones that have",
    Math.abs(at[3][0] - 9) < 1e-12 && Math.abs(at[4][1] - (5 + 2 * 0.3)) < 1e-12,
  );
}

// --- 6. two units turn independently -----------------------------------------

{
  const first = step(CARBON_DIOXIDE, [0, 0, 1], 90, [0, 0, 0]);
  const secondShape = CARBON_DIOXIDE.map(([x, y, z]) => [x, y + 8, z]);
  const second = step(secondShape, [1, 0, 0], 150, [0, 8, 4], { sites: [3, 4, 5] });
  const from = [...first.from, ...second.from];
  const to = [...first.to, ...second.to];
  const moves = [first.move, second.move];

  let worst = 0;
  for (const move of moves) {
    const truth = spans(from, move.sites);
    for (const phase of PHASES) {
      const at = morphedCoordinates(from, to, phase, moves);
      spans(at, move.sites).forEach((span, index) => {
        worst = Math.max(worst, Math.abs(span - truth[index]));
      });
    }
  }
  check(
    "two units in one step each keep their own shape",
    worst < 1e-6,
    `worst ${worst.toExponential(2)} A`,
  );
}

// --- 7. it writes into the array it was given, so a morph allocates nothing --

{
  const { from, to, move } = step(CARBON_DIOXIDE, [0, 0, 1], 45, [1, 1, 1]);
  const into = from.map(() => [0, 0, 0]);
  const first = morphedCoordinates(from, to, 0.4, [move], into);
  const second = morphedCoordinates(from, to, 0.6, [move], into);
  check("it writes into the array it was given", first === into && second === into);

  // Reuse has to be complete, not partial: a phase written over a previous one
  // must be that phase and not some of each. `fresh` is the same phase computed
  // into a new array, so the two can be compared at all -- `first` and `second`
  // are the one buffer and are equal by construction.
  const fresh = morphedCoordinates(from, to, 0.6, [move]);
  check(
    "a reused buffer holds the phase last asked for and nothing of the one before",
    into.every((point, at) => point.every((value, k) => Math.abs(value - fresh[at][k]) < 1e-12)),
  );
}

