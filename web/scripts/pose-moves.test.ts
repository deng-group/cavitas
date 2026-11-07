/**
 * A drag on the guest gizmo, as the rotation it composes.
 *
 * The fields hold extrinsic x-y-z angles and the gizmo turns about world axes,
 * so every turn goes through a matrix and back. These are the properties that
 * makes the two agree: the round trip is exact, a turn about x from nothing
 * reads as an x angle, and two turns compose as the matrices do.
 */
import { anglesFromRotation, multiplyMatrices, rotationAbout, rotationFromAngles } from "../src/lib/math";
import { slidPose, turnedPose } from "../src/lib/pose-moves";
import type { Mat3, Pose, Vec3 } from "../src/types";
import { check } from "./harness";

function near(first: Mat3, second: Mat3, tolerance = 1e-9): boolean {
  return first.every((row, i) => row.every((value, j) => Math.abs(value - second[i][j]) < tolerance));
}

const nothing: Pose = { angles: [0, 0, 0], shift: [0, 0, 0] };
let seed = 7;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 360 - 180;
const samples: Vec3[] = Array.from({ length: 200 }, () => [random(), random() / 2, random()]);

check(
  "angles read off a rotation rebuild that rotation",
  samples.every((angles) => near(rotationFromAngles(anglesFromRotation(rotationFromAngles(angles))), rotationFromAngles(angles))),
);

check(
  "a quarter turn about y still rebuilds its rotation",
  [90, -90].every((y) => {
    const rotation = rotationFromAngles([25, y, -40]);
    return near(rotationFromAngles(anglesFromRotation(rotation)), rotation);
  }),
);

const quarter = turnedPose(nothing, [1, 0, 0], Math.PI / 2).angles;
check(
  "a quarter turn about x from nothing reads as 90 on x alone",
  Math.abs(quarter[0] - 90) < 1e-9 && Math.abs(quarter[1]) < 1e-9 && Math.abs(quarter[2]) < 1e-9,
  quarter.join(", "),
);

const twice = turnedPose(turnedPose(nothing, [1, 0, 0], 0.4), [0, 0, 1], 1.1);
check(
  "an x turn then a z turn compose as the matrices do",
  near(
    rotationFromAngles(twice.angles),
    multiplyMatrices(rotationAbout([0, 0, 1], 1.1), rotationAbout([1, 0, 0], 0.4)),
  ),
);

check(
  "a turn leaves the offset alone, and a slide leaves the angles alone",
  turnedPose({ angles: [0, 0, 0], shift: [1, 2, 3] }, [0, 1, 0], 1).shift.join() === "1,2,3" &&
    slidPose({ angles: [10, 20, 30], shift: [1, 0, 0] }, [0.5, 0, -1]).angles.join() === "10,20,30",
);
