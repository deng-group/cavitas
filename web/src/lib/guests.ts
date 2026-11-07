import type { GuestDocument, Pose, Vec3 } from "../types";
import { apply, rotationFromAngles } from "./math";

/**
 * Reading a guest's pose against the arrangement it is being turned in.
 *
 * A still scene has one arrangement and it travels in the document: each
 * guest's body offsets, with its reference rotation undone, and the pose that
 * reproduces where the search or the file left it. `positionsFor` in
 * `state/store.ts` turns that body afresh, and nothing here is needed.
 *
 * A sequence has one arrangement per frame, and only the reference frame's is
 * in the document. A band is a guest moving — in the sequence this was written
 * for it walks five and a half angstroms out of the cavity it started in — so
 * the reference body frame describes the guest in exactly one of thirty-one
 * frames and misplaces it in the other thirty. The body frame is therefore read
 * from the frame on screen, which makes that frame the guest's zero: the fields
 * open at nothing on every frame, an angle says how far the molecule has been
 * turned from where that image has it, and Reset puts it back there. It is the
 * rule an existing guest already had — the structure as it arrived is its zero —
 * said once per frame.
 */

/** Whether a pose asks for anything, which in a sequence is a moved field. */
export function poseMoves(pose: Pose): boolean {
  return [0, 1, 2].some((axis) => pose.angles[axis] !== 0 || pose.shift[axis] !== 0);
}

/** The point a guest turns about: mass-weighted, as `cavitas.guest` builds it. */
export function centerOfMass(guest: GuestDocument, points: Vec3[]): Vec3 {
  const masses = guest.masses;
  let total = 0;
  const center: Vec3 = [0, 0, 0];
  points.forEach((point, atom) => {
    const mass = masses?.[atom] ?? 1;
    total += mass;
    for (let axis = 0; axis < 3; axis += 1) center[axis] += point[axis] * mass;
  });
  if (!total) return [...points[0]] as Vec3;
  return center.map((value) => value / total) as Vec3;
}

/**
 * Where a guest's atoms sit once a pose is read against one arrangement.
 *
 * The rotation is applied to the body as that arrangement holds it, never
 * composed onto coordinates a rotation already moved, so typing an angle twice
 * gives what typing it once gives and clearing the fields returns the guest
 * exactly to where the frame had it.
 */
export function posedAgainst(guest: GuestDocument, pose: Pose, held: Vec3[]): Vec3[] {
  const rotation = rotationFromAngles(pose.angles);
  const origin = centerOfMass(guest, held);
  const center = origin.map((value, axis) => value + pose.shift[axis]) as Vec3;
  return held.map((point) => {
    const offset = apply(rotation, point.map((value, axis) => value - origin[axis]) as Vec3);
    return center.map((value, axis) => value + offset[axis]) as Vec3;
  });
}
