/**
 * The camera-as-numbers conversion, checked exactly.
 *
 * The scene panel's six fields and one multiplier are a lossy-looking view of
 * an eight-number camera, and the claim they rest on is that they are not: any
 * view the mouse can reach reads out as numbers, and those numbers rebuild that
 * same view. That is a round trip through a quaternion and an Euler
 * decomposition, so it is checked as arithmetic rather than as a screenshot.
 *
 * The one place the round trip is allowed to fail is a quarter turn about y,
 * where the x and z rotations turn about the same axis and only their sum
 * survives. The check there is that the *view* still comes back, not the
 * angles — which is the property a user actually depends on.
 */

import { check } from "./harness";
import {
  anglesToQuaternion,
  quaternionToAngles,
  homeFrom,
  frameOf,
  viewFrom,
  cameraIsMoved,
  HOME_FRAME,
  latticeBlockCentre,
  viewHoldingPoint,
  visibleBand,
} from "../src/viewer/frame";
import { rotate } from "../src/viewer/pivot";

const near = (left, right, tolerance = 1e-9) =>
  left.every((value, index) => Math.abs(value - right[index]) < tolerance);

/** The matrix `rotationFromAngles` builds, to check the quaternion against. */
function rotationFromAngles([ax, ay, az]) {
  const [x, y, z] = [ax, ay, az].map((value) => (value * Math.PI) / 180);
  const [cx, sx, cy, sy, cz, sz] = [
    Math.cos(x),
    Math.sin(x),
    Math.cos(y),
    Math.sin(y),
    Math.cos(z),
    Math.sin(z),
  ];
  return [
    [cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
    [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
    [-sy, cy * sx, cy * cx],
  ];
}

// --- the rotation the panel's angles mean ----------------------------------
//
// The camera and a guest pose have to agree on what "30 degrees about x" is,
// or a figure described in one convention cannot be reproduced in the other.
for (const angles of [
  [0, 0, 0],
  [30, 0, 0],
  [0, 45, 0],
  [0, 0, -60],
  [12, -34, 56],
  [-170, 20, 95],
]) {
  const quaternion = anglesToQuaternion(angles);
  const matrix = rotationFromAngles(angles);
  const columns = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map((axis) => rotate(quaternion, axis));
  check(
    `the quaternion for ${angles.join(", ")} is the pose convention's own rotation`,
    columns.every((column, axis) => near(column, [matrix[0][axis], matrix[1][axis], matrix[2][axis]], 1e-12)),
  );
}

// --- angles out of a rotation and back in ----------------------------------
for (const angles of [
  [0, 0, 0],
  [30, 0, 0],
  [0, 45, 0],
  [0, 0, -60],
  [12, -34, 56],
  [-170, 20, 95],
  [179, -89.5, -179],
]) {
  const read = quaternionToAngles(anglesToQuaternion(angles));
  check(
    `${angles.join(", ")} reads back as itself`,
    near(read, angles, 1e-8),
    `got ${read.map((value) => value.toFixed(6)).join(", ")}`,
  );
}

// A quarter turn about y loses which of x and z the turn belonged to, but must
// not lose the turn: the view it describes has to come back unchanged.
{
  const original = anglesToQuaternion([40, 90, 25]);
  const rebuilt = anglesToQuaternion(quaternionToAngles(original));
  const sameTurn = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].every((axis) => near(rotate(original, axis), rotate(rebuilt, axis), 1e-9));
  check("a quarter turn about y reads back as the same view, if not the same angles", sameTurn);
}

// --- the whole frame, against a framing --------------------------------------
const CAMERA_Z = -150;
const home = homeFrom([-2, 3, -1, -190, 0, 0, 0, 1], CAMERA_Z);

check(
  "the framing the scene opened at reads as square on, centred and fitted",
  near(frameOf(home.view, home, CAMERA_Z).angles, [0, 0, 0], 1e-12) &&
    near(frameOf(home.view, home, CAMERA_Z).offset, [0, 0, 0], 1e-12) &&
    Math.abs(frameOf(home.view, home, CAMERA_Z).zoom - 1) < 1e-12,
);

check("the opening frame is not reported as moved", !cameraIsMoved(HOME_FRAME));

// A member swap registers the next lattice to the one already on screen. The
// block centre includes one-sided repeats, and the view correction changes
// only translation: a comparison must not quietly alter zoom or orientation.
{
  const matrix = [
    [10, 0, 0],
    [2, 8, 0],
    [0, 1, 6],
  ];
  const centre = latticeBlockCentre(matrix, [
    [0, 0, 0],
    [10, 0, 0],
    [20, 0, 0],
  ]);
  check("a one-sided three-cell repeat is centred as one lattice block", near(centre, [16, 4.5, 3]));

  const view = [-6, -4.5, -3, -190, 0.1, -0.2, 0.3, 0.9];
  const shifted = viewHoldingPoint(view, [6, 4.5, 3], [5.8, 4.6, 3.1]);
  check(
    "registering a new lattice centre preserves the camera turn and zoom",
    near(shifted.slice(0, 3), [-5.8, -4.6, -3.1]) && near(shifted.slice(3), view.slice(3)),
  );
}

// The viewer stays full-bleed under the surfaces floating over it, so a framing
// is fitted inside the band they leave and centred in it, rather than measured
// against the canvas element itself. There are two of them and they take
// opposite edges.
const mid = (band) => (band.from + band.to) / 2;
const span = (band) => band.to - band.from;

check(
  "a panel on the right leaves the band to its left",
  span(visibleBand({ left: 0, width: 1200 }, null, { left: 860 })) === 860 &&
    mid(visibleBand({ left: 0, width: 1200 }, null, { left: 860 })) === 430,
);
check(
  "an inset viewer and panel use their page positions rather than assuming zero",
  span(visibleBand({ left: 40, width: 1000 }, null, { left: 740 })) === 700 &&
    mid(visibleBand({ left: 40, width: 1000 }, null, { left: 740 })) === 390,
);
check(
  "a list on the left leaves the band to its right",
  span(visibleBand({ left: 0, width: 1200 }, { right: 340 }, null)) === 860 &&
    mid(visibleBand({ left: 0, width: 1200 }, { right: 340 }, null)) === 770,
);
check(
  "a list and a panel together leave the band between them",
  span(visibleBand({ left: 0, width: 1440 }, { right: 340 }, { left: 1100 })) === 760 &&
    mid(visibleBand({ left: 0, width: 1440 }, { right: 340 }, { left: 1100 })) === 720,
);
check(
  "a wide list and a narrow panel leave a band between their two edges",
  span(visibleBand({ left: 0, width: 1000 }, { right: 400 }, { left: 800 })) === 400 &&
    mid(visibleBand({ left: 0, width: 1000 }, { right: 400 }, { left: 800 })) === 600,
);
check(
  "a full-window panel does not invent a side-by-side band",
  span(visibleBand({ left: 0, width: 600 }, null, { left: 0 })) === 600 &&
    mid(visibleBand({ left: 0, width: 600 }, null, { left: 0 })) === 300,
);
check(
  "and neither does a list that covers the window",
  span(visibleBand({ left: 0, width: 600 }, { right: 600 }, null)) === 600 &&
    mid(visibleBand({ left: 0, width: 600 }, { right: 600 }, null)) === 300,
);

for (const frame of [
  { angles: [0, 0, 0], offset: [0, 0, 0], zoom: 1 },
  { angles: [15, -25, 40], offset: [1.5, -0.25, 3], zoom: 2.5 },
  { angles: [-90, 0, 0], offset: [0, 0, -7.125], zoom: 0.4 },
]) {
  const read = frameOf(viewFrom(frame, home, CAMERA_Z), home, CAMERA_Z);
  check(
    `zoom ${frame.zoom} at ${frame.angles.join(", ")} survives the round trip`,
    near(read.angles, frame.angles, 1e-8) &&
      near(read.offset, frame.offset, 1e-9) &&
      Math.abs(read.zoom - frame.zoom) < 1e-9,
    `got zoom ${read.zoom.toFixed(6)}`,
  );
}

// Zoom is a multiplier on the framing, so twice the zoom must be half the gap
// between the camera and the scene — the same quantity `zoomAbout` scales.
{
  const closer = viewFrom({ ...HOME_FRAME, zoom: 2 }, home, CAMERA_Z);
  check(
    "doubling the zoom halves the distance the scene sits at",
    Math.abs((CAMERA_Z - closer[3]) * 2 - home.depth) < 1e-9,
  );
}

// An offset is where the middle of the screen went, and `-m` is that point, so
// asking for one angstrom along x must move the centre one angstrom along x.
{
  const panned = viewFrom({ ...HOME_FRAME, offset: [1, 0, 0] }, home, CAMERA_Z);
  check(
    "an offset of one angstrom moves the centre of the screen by one angstrom",
    near([-panned[0], -panned[1], -panned[2]], [-home.view[0] + 1, -home.view[1], -home.view[2]], 1e-12),
  );
}
