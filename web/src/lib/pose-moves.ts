import type { Pose, Vec3 } from "../types";
import { anglesFromRotation, multiplyMatrices, rotationAbout, rotationFromAngles } from "./math";

/**
 * What a drag on the guest gizmo does to a pose, as values in and values out.
 *
 * A pose is written as three extrinsic x-y-z angles because that is what Python
 * reads and what a person types, but a drag is not added to them: a turn about
 * one world axis moves all three angles at once, and near a quarter turn about
 * y adding degrees would jump. So a turn is composed on the rotation the drag
 * started from and only then written back as angles.
 */

/** The pose turned by `radians` about a world axis through the guest's centre. */
export function turnedPose(start: Pose, axis: Vec3, radians: number): Pose {
  const rotation = multiplyMatrices(rotationAbout(axis, radians), rotationFromAngles(start.angles));
  return { angles: anglesFromRotation(rotation), shift: start.shift };
}

/** The pose with its centre moved by `by` angstroms. */
export function slidPose(start: Pose, by: Vec3): Pose {
  return {
    angles: start.angles,
    shift: [start.shift[0] + by[0], start.shift[1] + by[1], start.shift[2] + by[2]],
  };
}
