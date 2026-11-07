import type { RigidMoveDocument, Vec3 } from "../types";
import { conjugate, multiply, normalized, squad, turnPoint, type Quaternion } from "./rigid";

/**
 * A played sequence drawn as one curve through its frames, not a chain of chords.
 *
 * **What is wrong with the straight line.** Playback fills each frame interval
 * by sliding every atom from where one frame puts it to where the next does, at
 * a constant rate. Inside an interval that is exactly right. At the frame
 * itself it is not: the direction changes in a single display frame and the
 * speed changes with it, so a sequence played at twelve frames a second is
 * drawn as twelve corners a second. Every atom turns instantaneously, which is
 * infinite acceleration, and at high display rates -- where there are five or
 * six drawn frames inside each interval and the eye has time to follow one atom
 * -- that reads as the whole structure ticking rather than moving.
 *
 * **Why this is not the honest default, despite looking like it.** The rule the
 * morph is built on is that nothing may be drawn travelling that the data does
 * not assert, and a straight line between two structures is the one path two
 * *unrelated* structures jointly support. A sequence is a different object. Its
 * frames are samples of one continuous motion, taken in order, on a time base
 * the sequence itself carries -- and for samples of a continuous path the
 * straight line is not the neutral reading. It asserts constant velocity within
 * each interval and a discontinuity at every sample, which is a claim about the
 * motion, and a false one. The curve below asserts continuous velocity instead.
 *
 * **Catmull-Rom, through the four frames bracketing the step.** For the step
 * from `P1` to `P2`, with `P0` before and `P3` after, at `t` in `[0, 1]`:
 *
 *     q(t) = ½[ (−t³ + 2t² − t) P0
 *             + ( 3t³ − 5t² + 2) P1
 *             + (−3t³ + 4t² + t) P2
 *             + (  t³ −  t²    ) P3 ]
 *
 * It **passes through every frame exactly** -- the weights are `(0,1,0,0)` at
 * `t = 0` and `(0,0,1,0)` at `t = 1`, so no frame is approximated and the
 * picture at a frame boundary is that frame and nothing blended with it. The
 * four weights **sum to 1 at every `t`** (their `t³`, `t²` and `t` terms cancel
 * identically), which is what makes the curve independent of where the origin
 * is and what lets the same weights carry each site's presence unchanged.
 * Velocity is continuous across the join, because the tangent this segment
 * leaves at `P2` and the next one arrives with are the same `(P3 − P1)/2`.
 *
 * **The parameter is time, not arc length.** The centripetal and chordal
 * variants are the ones usually recommended, and they are recommended for
 * curves fitted through points that carry no schedule. These points carry one:
 * frame `n` is at `n` frame intervals, and re-spacing the parameter by how far
 * the atoms happened to move would make the playback rate a function of the
 * structure. A sequence played at ten frames a second must take a tenth of a
 * second per frame whatever is in it, so the uniform parameterization is the
 * only one available here. That is a constraint, not a preference.
 *
 * **What it draws that the chord does not, and why that is the point.** Against
 * the straight line the curve deviates by
 *
 *     q(t) − lerp(t) = (2t³ − 3t² + t)(P1 − P2)
 *                    + ½(t³ − 2t² + t)(P2 − P0)
 *                    + ½(t³ −  t²   )(P3 − P1)
 *
 * and the three factors peak at `1/(6√3) ≈ 0.0962`, `4/27 ≈ 0.1481` and
 * `4/27` respectively. Two consequences decide whether this is admissible.
 *
 * First, **uniform motion and constant acceleration are drawn exactly**. The
 * tangent `(P3 − P1)/2` is the central difference, which is exact for a
 * quadratic, so the scheme reproduces every polynomial path up to degree two
 * and is third order above it -- a body at constant velocity is on the chord to
 * the last bit, and the deviation above is identically zero whenever the four
 * samples are collinear in time. The curve invents nothing where the samples
 * show nothing. Every departure from the chord is curvature the neighbouring
 * frames already state.
 *
 * Second, **it can leave the box of the two frames it is between**, and that is
 * not an evasion of the no-overshoot rule but the case the rule was not written
 * for. An atom sampled at `0, 1, 1, 0` -- one that went out and came back --
 * is drawn reaching `1.125` at the middle of the flat interval: a turning point
 * between two samples that bracket it. The straight line draws it stationary
 * there, which is the reading that is certainly wrong. The excursion is bounded
 * by the second differences of the data, so it is small exactly when the frames
 * are dense, which is the case this exists for.
 *
 * **A molecule that turned is not drawn by this curve**, because a cubic
 * through four samples of a 61-degree turn would shorten the bonds it is drawn
 * with. Its sites are overwritten by `glideUnitsInto` below -- squad through
 * the same four frames for the orientation, this curve for the centroid -- so
 * the whole structure moves on one continuous path and nothing deforms.
 *
 * **Where it does not apply at all**, and each of these falls back to the
 * chord: a gap the correspondence could not match, the wrap from the last frame
 * to the first, and a step whose two frames hold different sites, since an
 * arrival is a fade and a fade has no path. At the ends of the sequence the
 * missing neighbour is the endpoint itself repeated, which is the choice that
 * extrapolates nothing.
 */

/** The four Catmull-Rom weights at `phase`, in the order `P0 P1 P2 P3`. */
export function pathWeights(phase: number, into: Float64Array): Float64Array {
  const t = phase <= 0 ? 0 : phase >= 1 ? 1 : phase;
  const square = t * t;
  const cube = square * t;
  into[0] = 0.5 * (-cube + 2 * square - t);
  into[1] = 0.5 * (3 * cube - 5 * square + 2);
  into[2] = 0.5 * (-3 * cube + 4 * square + t);
  into[3] = 0.5 * (cube - square);
  return into;
}

/** One sequence's coordinates, as the driver holds them: a frame at a time. */
export interface Track {
  /** One borrowed frame, `sites × 3`, valid until the next frame read. */
  frame(index: number): Float32Array;
  sites: number;
}

/**
 * Where every site stands part way along the curve, into a list and a buffer.
 *
 * Each borrowed frame is consumed before the next read. Point vectors accumulate
 * in double precision; the upload buffer is rounded to float32 only after all
 * four contributions, as in the original expression. A glide reuses both outputs.
 */
export function glideInto(
  track: Track,
  frames: readonly [number, number, number, number],
  phase: number,
  points: Vec3[],
  flat: Float32Array,
  weights: Float64Array,
): Vec3[] {
  pathWeights(phase, weights);
  for (let corner = 0; corner < 4; corner += 1) {
    const source = track.frame(frames[corner]);
    const weight = weights[corner];
    for (let site = 0; site < track.sites; site += 1) {
      const at = site * 3;
      const point = points[site] ?? (points[site] = [0, 0, 0]);
      for (let axis = 0; axis < 3; axis += 1) {
        const value = weight * source[at + axis];
        point[axis] = corner === 0 ? value : point[axis] + value;
      }
    }
  }
  for (let site = 0; site < track.sites; site += 1) {
    const at = site * 3;
    const point = points[site];
    flat[at] = point[0]; flat[at + 1] = point[1]; flat[at + 2] = point[2];
  }
  return points;
}

/** The turns either side of a gap, which are what curve the rotation in it. */
export interface UnitTurns {
  /** The units that turned across this gap. Nothing else is drawn as a body. */
  at: readonly RigidMoveDocument[];
  /** The gap before, for the tangent. Empty where the sequence ends or it did not turn. */
  before: readonly RigidMoveDocument[];
  /** The gap after, likewise. */
  after: readonly RigidMoveDocument[];
}

/** The same unit in a neighbouring gap, or nothing. Units are named by their sites. */
function sameUnit(
  unit: RigidMoveDocument,
  among: readonly RigidMoveDocument[],
): RigidMoveDocument | undefined {
  return among.find(
    (other) =>
      other.sites.length === unit.sites.length &&
      other.sites.every((site, at) => site === unit.sites[at]),
  );
}

/** One unit's centre at one frame, from the coordinates the page carries. */
function centreOf(track: Track, frame: number, sites: readonly number[], into: Vec3): Vec3 {
  const source = track.frame(frame);
  into[0] = into[1] = into[2] = 0;
  for (const site of sites) {
    into[0] += source[site * 3];
    into[1] += source[site * 3 + 1];
    into[2] += source[site * 3 + 2];
  }
  into[0] /= sites.length;
  into[1] /= sites.length;
  into[2] /= sites.length;
  return into;
}

/**
 * Every molecule that turned, drawn as a turning body along the same window.
 *
 * Run after `glideInto`, over the same four frames and the same phase, and it
 * overwrites the sites of each unit that turned across this gap. The rule is
 * the one `rigid.ts` already states for a single step, carried to a sequence:
 * **the body turns, the centre travels, and nothing inside it changes shape.**
 *
 * - The **orientation** is squad through the unit's orientation at all four
 *   frames, so the angular velocity is continuous across a frame instead of
 *   restarting at each one. Python ships a rotation per gap, which is the turn
 *   *relative to the frame before*, so the window is composed out of three of
 *   them: the gap behind, inverted, is where the unit came from; this gap is
 *   where it is going; that one composed with the next is where it goes after.
 *   A gap with no entry for this unit is a gap it did not turn in, which is the
 *   identity and needs no special case.
 * - The **centre** is the ordinary Catmull-Rom of the four frames' centres,
 *   taken from the coordinates themselves rather than from the shipped
 *   centroids, so a neighbour gap that shipped no rotation still contributes
 *   its real position to the tangent.
 * - The **shape residual** -- the little a "rigid" unit is not -- rides the
 *   same cubic, in the body's own coordinates. A single step blends it straight
 *   because a single step has nowhere else to look; over a window it would be
 *   the last corner left, and a small one still reads: the guest's own
 *   displacement between two sampled instants is itself small, so a residual of
 *   five thousandths of an angstrom turning direction at a frame is several
 *   degrees of velocity, which was measured at 6 to 9 on a real band before
 *   this was curved.
 *
 * At either end of the gap the weights are `(0, 1, 0, 0)` and squad's own
 * `2t(1 − t)` is zero, so the unit lands on that frame's pose exactly, which is
 * the property the whole curve is built on.
 */
export function glideUnitsInto(
  track: Track,
  frames: readonly [number, number, number, number],
  phase: number,
  turns: UnitTurns,
  points: Vec3[],
  flat: Float32Array,
  weights: Float64Array,
): void {
  if (!turns.at.length) return;
  pathWeights(phase, weights);
  const [w0, w1, w2, w3] = weights;
  const [back, from, to, ahead] = frames;

  const here: Vec3 = [0, 0, 0];
  const there: Vec3 = [0, 0, 0];
  const behind: Vec3 = [0, 0, 0];
  const beyond: Vec3 = [0, 0, 0];
  const body: Vec3 = [0, 0, 0];
  const landed: Vec3 = [0, 0, 0];

  for (const unit of turns.at) {
    const turn = normalized(unit.quaternion);
    const previous = sameUnit(unit, turns.before);
    const next = sameUnit(unit, turns.after);
    // Where the unit was, and where it goes next, both said relative to the
    // pose it holds at `from` -- which is the identity, and the frame the body
    // offsets below are measured in.
    const q0 = previous ? conjugate(normalized(previous.quaternion)) : ([1, 0, 0, 0] as Quaternion);
    const q3 = next ? multiply(normalized(next.quaternion), turn) : turn;
    const rotation = squad(q0, [1, 0, 0, 0], turn, q3, phase);
    // Each frame's pose undone, so every offset below is the same atom seen
    // from the same place -- the body frame the unit holds at `from`.
    const undone = [conjugate(q0), conjugate(turn), conjugate(q3)] as const;

    centreOf(track, from, unit.sites, here);
    centreOf(track, to, unit.sites, there);
    centreOf(track, back, unit.sites, behind);
    centreOf(track, ahead, unit.sites, beyond);
    const cx = w0 * behind[0] + w1 * here[0] + w2 * there[0] + w3 * beyond[0];
    const cy = w0 * behind[1] + w1 * here[1] + w2 * there[1] + w3 * beyond[1];
    const cz = w0 * behind[2] + w1 * here[2] + w2 * there[2] + w3 * beyond[2];

    const centres = [behind, here, there, beyond];
    for (const site of unit.sites) {
      const point = points[site] ?? (points[site] = [0, 0, 0]);
      point[0] = point[1] = point[2] = 0;
    }
    for (let corner = 0; corner < 4; corner += 1) {
      const source = track.frame(frames[corner]);
      const centre = centres[corner];
      const weight = weights[corner];
      for (const site of unit.sites) {
        const at = site * 3;
        landed[0] = source[at] - centre[0];
        landed[1] = source[at + 1] - centre[1];
        landed[2] = source[at + 2] - centre[2];
        // `from` is the body frame itself, so its offset needs no undoing.
        if (corner !== 1) turnPoint(undone[corner < 1 ? 0 : corner - 1], landed, landed);
        const point = points[site];
        point[0] += weight * landed[0];
        point[1] += weight * landed[1];
        point[2] += weight * landed[2];
      }
    }
    for (const site of unit.sites) {
      const at = site * 3;
      const point = points[site];
      turnPoint(rotation, point, body);
      point[0] = flat[at] = body[0] + cx;
      point[1] = flat[at + 1] = body[1] + cy;
      point[2] = flat[at + 2] = body[2] + cz;
    }
  }
}
