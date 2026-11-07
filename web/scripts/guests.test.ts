/**
 * Reading a guest's pose against the frame it is being turned in.
 *
 * A still scene carries the body a guest is turned in, and `positionsFor` uses
 * it. A sequence carries one body per frame and ships only the reference
 * frame's, so the panel reads the body off the frame on screen instead. These
 * are the properties that makes the fields mean anything: the frame is the
 * zero, the rotation is fresh rather than composed, and the molecule is moved
 * as a body.
 */
import { centerOfMass, poseMoves, posedAgainst } from "../src/lib/guests";
import { guestPositions } from "../src/lib/contacts";
import type { GuestDocument, Pose, SceneDocument, Vec3 } from "../src/types";
import { check } from "./harness";

/** A linear CO2 lying along x, whose centre of mass is its carbon. */
const GUEST: GuestDocument = {
  source: "structure",
  label: "A1",
  sites: [0, 1, 2],
  masses: [12.011, 15.999, 15.999],
  center: [0, 0, 0],
  angles: [0, 0, 0],
  shift: [0, 0, 0],
  bodyOffsets: [
    [0, 0, 0],
    [1.16, 0, 0],
    [-1.16, 0, 0],
  ],
};

/** Where one frame of a band holds that molecule: moved, and lying along y. */
const HELD: Vec3[] = [
  [4, 5, 6],
  [4, 6.16, 6],
  [4, 3.84, 6],
];

const nothing: Pose = { angles: [0, 0, 0], shift: [0, 0, 0] };
const turned: Pose = { angles: [0, 0, 90], shift: [0, 0, 0] };

function close(first: Vec3[], second: Vec3[], tolerance = 1e-9): boolean {
  return first.every((point, atom) =>
    point.every((value, axis) => Math.abs(value - second[atom][axis]) < tolerance),
  );
}

function span(points: Vec3[], first: number, second: number): number {
  return Math.hypot(
    ...([0, 1, 2].map((axis) => points[first][axis] - points[second][axis]) as Vec3),
  );
}

check(
  "the centre a guest turns about is mass-weighted, not the plain centroid",
  Math.abs(centerOfMass(GUEST, HELD)[1] - 5) < 1e-9,
  `got ${centerOfMass(GUEST, HELD).join(", ")}`,
);

check(
  "a guest with no masses falls back to its centroid",
  centerOfMass({ ...GUEST, masses: undefined }, HELD)[1] === 5,
);

check(
  "the frame is the zero: an untouched pose leaves the molecule where the frame has it",
  close(posedAgainst(GUEST, nothing, HELD), HELD),
);

check(
  "a pose is read against the frame, not against the body the document carries",
  // The document has this molecule along x at the origin; the frame has it
  // along y at (4, 5, 6). Turning it 90 degrees about z has to take the frame's
  // molecule to x, not the document's to y.
  Math.abs(posedAgainst(GUEST, turned, HELD)[1][0] - (4 - 1.16)) < 1e-9,
  `got ${posedAgainst(GUEST, turned, HELD)[1].join(", ")}`,
);

check(
  "typing an angle twice gives what typing it once gives",
  close(
    posedAgainst(GUEST, turned, posedAgainst(GUEST, turned, HELD)),
    posedAgainst(GUEST, { angles: [0, 0, 180], shift: [0, 0, 0] }, HELD),
    1e-9,
  ),
);

check(
  "turning a guest keeps its bonds the length the frame had them",
  Math.abs(span(posedAgainst(GUEST, turned, HELD), 0, 1) - span(HELD, 0, 1)) < 1e-12,
);

check(
  "an offset moves the whole body and turns none of it",
  close(
    posedAgainst(GUEST, { angles: [0, 0, 0], shift: [0.5, 0, -0.25] }, HELD),
    HELD.map((point) => [point[0] + 0.5, point[1], point[2] - 0.25] as Vec3),
  ),
);

check("a pose that says nothing is not a move", !poseMoves(nothing));
check("a pose that says something is", poseMoves(turned));

const scene = {
  lattice: {
    matrix: [[20, 0, 0], [0, 20, 0], [0, 0, 20]],
    inverse: [[0.05, 0, 0], [0, 0.05, 0], [0, 0, 0.05]],
    lengths: [20, 20, 20],
    angles: [90, 90, 90],
    volume: 8000,
  },
  sites: GUEST.sites.map((_, atom) => ({
    symbol: atom === 0 ? "C" : "O",
    cartesian: GUEST.bodyOffsets[atom],
    fractional: GUEST.bodyOffsets[atom].map((value) => value / 20) as Vec3,
  })),
  guests: [GUEST],
} as unknown as SceneDocument;

check(
  "the clearance reads the same body: with a frame it turns the frame's molecule",
  close(guestPositions(scene, "A1", turned, HELD)!, posedAgainst(GUEST, turned, HELD)),
);

check(
  "and without one it turns the body the document reports",
  close(guestPositions(scene, "A1", nothing)!, GUEST.bodyOffsets),
);
