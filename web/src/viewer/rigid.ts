import type { RigidMoveDocument, Vec3 } from "../types";

/**
 * A molecule that turned, interpolated as a body rather than atom by atom.
 *
 * **A straight line between two positions of a turning molecule is a chord, and
 * a chord cuts inside the arc.** A CO2 oxygen sits 1.16 A from its carbon: a
 * thirty-degree turn drawn straight loses 0.040 A of that, ninety degrees loses
 * 0.34 A, and a half turn loses the whole 1.16 A -- the molecule passes through
 * its own centroid at the midpoint and is, for one frame, a picture of nothing.
 * Python fits each unit by Kabsch and ships the rotation; this is the half that
 * draws it.
 *
 * **What is drawn is a rotation about the moving centroid, and that is
 * deliberately not the true rigid motion.** By Chasles' theorem the motion
 * between two poses is a *screw* -- a rotation about an axis together with a
 * translation along that same axis -- which is what ScLERP on dual quaternions
 * computes and what ChimeraX's `corkscrew` morph draws. Separating the rotation
 * from its translation the way this does is frame-dependent and, outside the
 * small-motion limit, traces a genuinely different curve; it is the same
 * distinction that moved character skinning from linear blending to
 * dual-quaternion blending.
 *
 * **The straight centroid is taken anyway, because it is the claim the data
 * supports.** Both structures state where the unit's centroid is. Neither
 * states that it travelled a helix to get there. A morph is a difference made
 * visible, not a path, so where the honest choice and the physically truer one
 * disagree, the honest one wins: ScLERP would draw an arc the fit invented.
 * Nothing is lost geometrically either way -- `|p(s) - c(s)|` is constant for
 * every atom at every phase under this construction, which is the property
 * `scripts/rigid.test.mjs` asserts.
 *
 * **Lasseter's decoupling warning does not bite here.** He warns that when one
 * spline drives both path and timing, the arc flattens as the action speeds up.
 * Here the rotation *is* the path -- there is no separate path spline to
 * flatten -- so a single phase driving both is correct rather than a
 * compromise. Recorded so nobody re-derives it.
 */

/** A quaternion `(w, x, y, z)`, as Python ships it, with `w >= 0`. */
export type Quaternion = readonly [number, number, number, number];

const IDENTITY: Quaternion = [1, 0, 0, 0];

/**
 * The part of one turn that has happened by `phase`, as a quaternion.
 *
 * This is Shoemake's slerp from the identity to the shipped rotation, which is
 * the geodesic at constant angular velocity -- and constant angular velocity is
 * exactly what makes a rotating rigid body trace a circular arc rather than
 * something that merely ends in the right place. Normalize and choose the
 * quaternion sign with `w >= 0`, so even an external scene takes the short arc.
 */
export function turnBy(quaternion: Quaternion | number[], phase: number): Quaternion {
  const length = Math.hypot(...quaternion);
  if (length < 1e-12) return IDENTITY;
  const sign = quaternion[0] < 0 ? -1 : 1;
  const w = Math.min(1, Math.max(0, sign * quaternion[0] / length));
  const half = Math.acos(w);
  const spread = Math.sin(half);
  // A rotation of nothing has no axis to read off the vector part, and the
  // fraction below would be 0/0. The units Python ships have all turned at
  // least five degrees, so this is a guard rather than a case.
  if (spread < 1e-12) return IDENTITY;
  const scale = sign * Math.sin(phase * half) / (spread * length);
  return [
    Math.cos(phase * half),
    quaternion[1] * scale,
    quaternion[2] * scale,
    quaternion[3] * scale,
  ];
}

/**
 * One point through a rotation, by the quaternion sandwich written out.
 *
 * `v + 2w(u x v) + 2u x (u x v)` is `q v q*` with the half-angle algebra done
 * on paper, which is nine multiplies rather than two quaternion products.
 */
export function turnPoint(quaternion: Quaternion, point: Vec3, into: Vec3): Vec3 {
  const [w, x, y, z] = quaternion;
  const [px, py, pz] = point;
  const cx = y * pz - z * py;
  const cy = z * px - x * pz;
  const cz = x * py - y * px;
  into[0] = px + 2 * (w * cx + y * cz - z * cy);
  into[1] = py + 2 * (w * cy + z * cx - x * cz);
  into[2] = pz + 2 * (w * cz + x * cy - y * cx);
  return into;
}

/**
 * Where every atom stands part way through one step.
 *
 * Everything is on the straight line between its two positions, and then each
 * unit that turned is overwritten by its own rotation about its own moving
 * centroid. That order is the whole rule: a unit Python did not ship -- because
 * it deformed, because it barely turned, or because only one frame holds it --
 * is left on the line it was already on, which is why the fallback needs no
 * flag.
 *
 * `into` is written in place when it is given, so a morph in flight allocates
 * nothing per frame beyond what the rebuild it feeds allocates anyway.
 */
export function morphedCoordinates(
  from: Vec3[],
  to: Vec3[],
  phase: number,
  turns: readonly RigidMoveDocument[],
  into?: Vec3[],
): Vec3[] {
  const out = into ?? new Array<Vec3>(from.length);
  for (let site = 0; site < from.length; site += 1) {
    const start = from[site];
    const end = to[site];
    const at = out[site] ?? (out[site] = [0, 0, 0]);
    at[0] = start[0] + (end[0] - start[0]) * phase;
    at[1] = start[1] + (end[1] - start[1]) * phase;
    at[2] = start[2] + (end[2] - start[2]) * phase;
  }

  const offset: Vec3 = [0, 0, 0];
  for (const turn of turns) {
    const rotation = turnBy(turn.quaternion, phase);
    const full = turnBy(turn.quaternion, 1);
    const inverse: Quaternion = [full[0], -full[1], -full[2], -full[3]];
    const targetOffset: Vec3 = [0, 0, 0];
    // The centroid travels straight while the body turns about it, which is the
    // decision this module's own note argues for at length.
    const cx = turn.start[0] + (turn.end[0] - turn.start[0]) * phase;
    const cy = turn.start[1] + (turn.end[1] - turn.start[1]) * phase;
    const cz = turn.start[2] + (turn.end[2] - turn.start[2]) * phase;
    for (const site of turn.sites) {
      const start = from[site];
      if (!start) continue;
      offset[0] = to[site][0] - turn.end[0];
      offset[1] = to[site][1] - turn.end[1];
      offset[2] = to[site][2] - turn.end[2];
      turnPoint(inverse, offset, targetOffset);
      // Blend the small shape residual in the body's coordinates. This lands
      // exactly on both endpoints, is reversible, and stays within the maximum
      // endpoint radius used by the whole-sequence display envelope.
      for (let axis = 0; axis < 3; axis++) {
        offset[axis] = (1 - phase) * (start[axis] - turn.start[axis]) + phase * targetOffset[axis];
      }
      const at = out[site];
      turnPoint(rotation, offset, at);
      at[0] += cx;
      at[1] += cy;
      at[2] += cz;
    }
  }
  return out;
}

// ---------------------------------------------------------------- squad ----
//
// A sequence of poses needs one more thing than a step between two does. Slerp
// turns a body at a constant angular velocity from where it is to where it
// lands, which is exactly right inside one gap and wrong at the frame: the axis
// and the rate change in a single display frame, so a path whose guest turns
// 43 degrees, then 61, then 14 is drawn as three separate turns that stop and
// restart rather than as one motion. That is the rotational twin of the corner
// `glide.ts` exists to remove, and it is answered the same way and for the same
// reason -- the frames are samples of one continuous rotation, and piecewise
// slerp asserts an angular-velocity discontinuity at every sample that the data
// does not contain.
//
// **Squad** (Shoemake, "Animating Rotation with Quaternion Curves", SIGGRAPH
// '85) is the spherical cubic: it passes through every sampled orientation
// exactly and is continuous in angular velocity across the join, built from the
// same four-point window the position spline uses.
//
//     squad(q1, a1, a2, q2; t) = slerp( slerp(q1, q2, t), slerp(a1, a2, t), 2t(1 - t) )
//     a_i = q_i · exp( −( log(q_i⁻¹ q_{i+1}) + log(q_i⁻¹ q_{i−1}) ) / 4 )
//
// **It cannot deform anything, and that is why it is admissible here.** The
// result is a unit quaternion, so it is a rotation, so every distance inside
// the body is preserved exactly whatever the curve does between samples -- the
// one property a structure morph may never break, and the one the chord breaks
// outright. Like its positional twin it may swing outside the geodesic between
// two samples, and for the same reason: that is the curvature the neighbouring
// frames state.

/** The Hamilton product. `multiply(a, b)` applies `b` first, then `a`. */
export function multiply(a: Quaternion, b: Quaternion): Quaternion {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ];
}

/** The rotation undone, which for a unit quaternion is its conjugate. */
export function conjugate(q: Quaternion): Quaternion {
  return [q[0], -q[1], -q[2], -q[3]];
}

/** A quaternion scaled back onto the unit sphere, or the identity if it is nothing. */
export function normalized(q: Quaternion | number[]): Quaternion {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  if (length < 1e-12) return IDENTITY;
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

/**
 * Slerp between two orientations, along the arc they are already on.
 *
 * It does **not** flip either end onto the short arc. The window is put in one
 * hemisphere before any of this runs (see `hemisphere` below), and a flip
 * applied again in here would undo that for one of squad's three slerps and not
 * the others, which is a curve with a seam in it.
 */
export function slerpQuaternion(a: Quaternion, b: Quaternion, t: number): Quaternion {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  // Two orientations a hair apart have a vanishing sin(theta) to divide by, and
  // the straight blend is within float noise of the arc there anyway.
  if (dot > 0.9995 || dot < -0.9995) {
    return normalized([
      a[0] + (b[0] - a[0]) * t,
      a[1] + (b[1] - a[1]) * t,
      a[2] + (b[2] - a[2]) * t,
      a[3] + (b[3] - a[3]) * t,
    ]);
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const spread = Math.sin(theta);
  const here = Math.sin((1 - t) * theta) / spread;
  const there = Math.sin(t * theta) / spread;
  return [
    a[0] * here + b[0] * there,
    a[1] * here + b[1] * there,
    a[2] * here + b[2] * there,
    a[3] * here + b[3] * there,
  ];
}

/** `q` flipped, if that is the end of it nearer `to`. */
function hemisphere(q: Quaternion, to: Quaternion): Quaternion {
  const dot = q[0] * to[0] + q[1] * to[1] + q[2] * to[2] + q[3] * to[3];
  return dot < 0 ? [-q[0], -q[1], -q[2], -q[3]] : q;
}

/** The pure quaternion `log(q)` of a unit quaternion, as its vector part. */
function logOf(q: Quaternion): Vec3 {
  const w = Math.min(1, Math.max(-1, q[0]));
  const spread = Math.hypot(q[1], q[2], q[3]);
  if (spread < 1e-12) return [0, 0, 0];
  const angle = Math.atan2(spread, w);
  const scale = angle / spread;
  return [q[1] * scale, q[2] * scale, q[3] * scale];
}

/** `exp` of a pure quaternion given as its vector part. */
function expOf(v: Vec3): Quaternion {
  const angle = Math.hypot(v[0], v[1], v[2]);
  if (angle < 1e-12) return IDENTITY;
  const scale = Math.sin(angle) / angle;
  return [Math.cos(angle), v[0] * scale, v[1] * scale, v[2] * scale];
}

/** Squad's control point for `here`, given the orientations either side of it. */
function control(before: Quaternion, here: Quaternion, after: Quaternion): Quaternion {
  const inverse = conjugate(here);
  const forward = logOf(multiply(inverse, after));
  const backward = logOf(multiply(inverse, before));
  return multiply(here, expOf([
    -(forward[0] + backward[0]) / 4,
    -(forward[1] + backward[1]) / 4,
    -(forward[2] + backward[2]) / 4,
  ]));
}

/**
 * The orientation part way from `q1` to `q2`, curved by the two outside it.
 *
 * Exact at both ends -- `t = 0` is `q1` and `t = 1` is `q2`, because squad's
 * blend weight `2t(1 - t)` is zero at both -- so no frame is approximated, and
 * the frame a boundary lands on is that frame's own orientation.
 */
export function squad(
  q0: Quaternion,
  q1: Quaternion,
  q2: Quaternion,
  q3: Quaternion,
  t: number,
): Quaternion {
  // One hemisphere, chained outward from `q1`, so every arc below is the short
  // one and squad's three slerps agree about which way round the sphere is.
  const here = normalized(q1);
  const before = hemisphere(normalized(q0), here);
  const after = hemisphere(normalized(q2), here);
  const beyond = hemisphere(normalized(q3), after);
  if (t <= 0) return here;
  if (t >= 1) return after;
  return slerpQuaternion(
    slerpQuaternion(here, after, t),
    slerpQuaternion(control(before, here, after), control(here, after, beyond), t),
    2 * t * (1 - t),
  );
}
