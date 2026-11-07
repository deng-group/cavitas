/**
 * A molecule that turns across a sequence, and the four claims that admit it.
 *
 * The position curve in `glide.ts` may not draw a turning body: a cubic through
 * four samples of a sixty-degree turn shortens the bonds it is drawn with, and
 * an atom drawn nearer its neighbour than the data puts it is the one thing
 * interpolation may never do. So a unit that turned is drawn as a body -- squad
 * through its orientation at the four frames, the cubic for its centre -- and
 * these are the properties that make that admissible rather than merely smooth.
 *
 * 1. **Every frame is landed on exactly.** Squad's blend weight `2t(1 − t)` is
 *    zero at both ends, so the pose at a frame boundary is that frame's pose.
 * 2. **Nothing deforms, ever.** The result is a unit quaternion, so it is a
 *    rotation, so every distance inside the body survives it whatever the curve
 *    does between samples. This is checked at twenty-one phases across a gap.
 * 3. **A uniform turn is reproduced exactly.** With equally spaced orientations
 *    the two control points collapse onto the samples themselves and squad is
 *    the plain geodesic -- the rotational twin of a constant velocity being
 *    drawn on the chord. So the curve invents nothing where the samples show
 *    nothing.
 * 4. **The join is continuous in velocity.** The one-sided derivative measured
 *    into a frame and out of it agree in the limit: halve the step and the gap
 *    between them halves, which is what C1 looks like from the outside. It is
 *    the *derivatives* that are compared and not the direction of travel --
 *    a turning body over a moving centre has phases where the two nearly
 *    cancel, and an angle between two near-zero displacements measures the
 *    cancellation rather than the curve.
 */

import { check } from "./harness";
import { glideUnitsInto } from "../src/viewer/glide";
import { squad, type Quaternion } from "../src/viewer/rigid";
import type { RigidMoveDocument, Vec3 } from "../src/types";

/** A rotation of `degrees` about z, as `(w, x, y, z)`. */
function aboutZ(degrees: number): Quaternion {
  const half = (degrees * Math.PI) / 360;
  return [Math.cos(half), 0, 0, Math.sin(half)];
}

function turned(point: Vec3, degrees: number): Vec3 {
  const angle = (degrees * Math.PI) / 180;
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return [point[0] * c - point[1] * s, point[0] * s + point[1] * c, point[2]];
}

/** A linear CO2 about its carbon, plus one framework atom that never moves. */
const BODY: Vec3[] = [
  [0, 0, 0],
  [1.16, 0, 0],
  [-1.16, 0, 0],
];
const SITES = 4;
const UNIT = [0, 1, 2];

/**
 * `turns` degrees per gap and `drift` angstrom per gap, as the driver holds it.
 *
 * The centre travels as well as turning, because separating the two is the
 * thing this construction does and a fixture that only turned would not test it.
 */
function band(turns: number[], drift = 0.7) {
  const count = turns.length + 1;
  const positions = new Float32Array(count * SITES * 3);
  let total = 0;
  for (let frame = 0; frame < count; frame += 1) {
    const centre: Vec3 = [drift * frame, 0.2 * frame, 0];
    BODY.forEach((point, at) => {
      const spun = turned(point, total);
      positions.set([spun[0] + centre[0], spun[1] + centre[1], spun[2] + centre[2]],
        (frame * SITES + at) * 3);
    });
    positions.set([9, 9, 9], (frame * SITES + 3) * 3);
    total += turns[frame] ?? 0;
  }
  const moves: RigidMoveDocument[][] = turns.map((degrees, gap) => [{
    sites: UNIT,
    quaternion: [...aboutZ(degrees)],
    start: [drift * gap, 0.2 * gap, 0],
    end: [drift * (gap + 1), 0.2 * (gap + 1), 0],
  }]);
  return { track: { frame: (index: number) => positions.subarray(index * SITES * 3, (index + 1) * SITES * 3), sites: SITES }, moves, count };
}

const weights = new Float64Array(4);

function drawn(fixture: ReturnType<typeof band>, gap: number, phase: number): Vec3[] {
  const points: Vec3[] = [];
  const flat = new Float32Array(SITES * 3);
  // Only the unit is asked for here: the rest of the structure is the position
  // curve's business and is covered by `glide.test.ts`.
  for (let site = 0; site < SITES; site += 1) points[site] = [0, 0, 0];
  const back = gap > 0 ? gap - 1 : gap;
  const ahead = gap + 2 < fixture.count ? gap + 2 : gap + 1;
  glideUnitsInto(
    fixture.track,
    [back, gap, gap + 1, ahead],
    phase,
    { at: fixture.moves[gap], before: fixture.moves[gap - 1] ?? [], after: fixture.moves[gap + 1] ?? [] },
    points,
    flat,
    weights,
  );
  return points;
}

const apart = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const frameOf = (fixture: ReturnType<typeof band>, frame: number): Vec3[] =>
  Array.from({ length: SITES }, (_v, site) => [
    fixture.track.frame(frame)[site * 3],
    fixture.track.frame(frame)[site * 3 + 1],
    fixture.track.frame(frame)[site * 3 + 2],
  ] as Vec3);

// --- 1. the frames themselves ------------------------------------------------

const UNEVEN = band([43, 61, 14, 30]);

const ends = [0, 1, 2, 3].flatMap((gap) => [
  Math.max(...UNIT.map((s) => apart(drawn(UNEVEN, gap, 0)[s], frameOf(UNEVEN, gap)[s]))),
  Math.max(...UNIT.map((s) => apart(drawn(UNEVEN, gap, 1)[s], frameOf(UNEVEN, gap + 1)[s]))),
]);
check("a turning body lands on every frame's own pose", Math.max(...ends) < 1e-6,
  String(Math.max(...ends)));

// --- 2. nothing deforms ------------------------------------------------------

let worstBond = 0;
for (let gap = 0; gap < 4; gap += 1) {
  for (let step = 0; step <= 20; step += 1) {
    const points = drawn(UNEVEN, gap, step / 20);
    worstBond = Math.max(
      worstBond,
      Math.abs(apart(points[0], points[1]) - 1.16),
      Math.abs(apart(points[0], points[2]) - 1.16),
      Math.abs(apart(points[1], points[2]) - 2.32),
    );
  }
}
// A thousandth of the float32 resolution of these coordinates is the floor;
// the frames ride as `Float32Array` and always will, so exactness here means
// exact to what the page can store.
check("no intra-unit distance changes at any phase of any gap", worstBond < 1e-5, String(worstBond));

// --- 3. a uniform turn is the plain geodesic ---------------------------------

const EVEN = band([40, 40, 40, 40]);
let worstGeodesic = 0;
for (let step = 0; step <= 10; step += 1) {
  const phase = step / 10;
  const points = drawn(EVEN, 1, phase);
  for (const site of UNIT) {
    // Where a constant-rate turn about a straight-travelling centre puts it.
    const centre: Vec3 = [0.7 * (1 + phase), 0.2 * (1 + phase), 0];
    const spun = turned(BODY[site], 40 * (1 + phase));
    worstGeodesic = Math.max(worstGeodesic,
      apart(points[site], [spun[0] + centre[0], spun[1] + centre[1], spun[2] + centre[2]]));
  }
}
check("a uniform turn is drawn as the plain geodesic, so the curve invents nothing",
  worstGeodesic < 1e-5, String(worstGeodesic));

const straightSquad = squad(aboutZ(-40), aboutZ(0), aboutZ(40), aboutZ(80), 0.5);
check("squad of equally spaced orientations is their midpoint",
  Math.abs(straightSquad[0] - aboutZ(20)[0]) < 1e-12 &&
  Math.abs(straightSquad[3] - aboutZ(20)[3]) < 1e-12);

// --- 4. the join is continuous in velocity -----------------------------------

/** The one-sided velocities into frame 2 and out of it, measured with step `h`. */
function velocities(h: number): { gap: number; speed: number } {
  const before = drawn(UNEVEN, 1, 1 - h);
  const on = drawn(UNEVEN, 1, 1);
  const after = drawn(UNEVEN, 2, h);
  let gap = 0;
  let speed = 0;
  for (const site of UNIT) {
    const left = on[site].map((v, i) => (v - before[site][i]) / h);
    const right = after[site].map((v, i) => (v - on[site][i]) / h);
    gap = Math.max(gap, Math.hypot(...left.map((v, i) => v - right[i])));
    speed = Math.max(speed, Math.hypot(...left));
  }
  return { gap, speed };
}

const coarse = velocities(0.04);
const fine = velocities(0.01);
// A corner would hold its gap however finely it was sampled. This one is
// proportional to the step, so its limit is zero: the join is C1, and what is
// left at any finite step is the body honestly turning. The speed is reported
// beside it so a fixture that stopped moving could not pass by default.
check("the one-sided velocities either side of a frame agree in the limit, so the join is C1",
  coarse.speed > 0.1 && coarse.gap > 1e-6 && Math.abs(fine.gap / coarse.gap - 0.25) < 0.05,
  `gap ${coarse.gap.toFixed(4)} at h=0.04 and ${fine.gap.toFixed(4)} at h=0.01, against a speed of ${coarse.speed.toFixed(3)}`);
