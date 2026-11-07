/**
 * The clearance readout, checked against the number Python gives.
 *
 * The panel measures a pose in the browser because a round trip to the kernel
 * per keystroke is a wait rather than a readout. That makes it the second
 * implementation of a quantity `cavitas.guest.pose_search.pose_contacts`
 * already computes, and an approximation that disagreed with Python would be
 * worse than a slower answer that did not.
 *
 * So the two are pinned to one file. `tests/test_viewer_contacts.py` writes
 * `contacts.fixture.json` — a real scene document, a spread of poses, and the
 * margin an insertion search measures for each — and asserts that Python still
 * produces those numbers. This asserts that the cell list in
 * `src/lib/contacts.ts` produces them too. Neither side needs the other
 * language to run, and neither can drift without the other failing.
 *
 * The second half checks the data structure rather than the formula: the cell
 * list has to give the same answer as looking at every point, including for a
 * guest walked far enough out that the shells have to grow.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { check } from "./harness";
import { readFileSync } from "node:fs";

import { poseContact, guestPositions } from "../src/lib/contacts";

/** This file reads a recorded fixture, so it still needs its own directory. */
const here = dirname(fileURLToPath(import.meta.url));

const fixture = JSON.parse(readFileSync(resolve(here, "contacts.fixture.json"), "utf-8"));
const { document: scene, label, poses, expected } = fixture;

/** The same tolerance `tests/test_viewer_contacts.py` holds Python to. */
const TOLERANCE = 1e-9;

// --- the margin the panel shows is the margin a search reports ---------------
poses.forEach((pose, index) => {
  const want = expected[index];
  const found = poseContact(scene, label, pose, {});
  const angles = pose.angles.join(", ");
  if (!found) {
    check(`pose ${angles} has a clearance`, false, "no contact found");
    return;
  }
  check(
    `pose ${angles} measures what pose_contacts measures`,
    Math.abs(found.margin - want.margin) < TOLERANCE &&
      Math.abs(found.distance - want.distance) < TOLERANCE &&
      found.guest === want.guest &&
      found.framework === want.framework,
    `${found.margin.toFixed(12)} ${found.guest}-${found.framework} against ` +
      `${want.margin.toFixed(12)} ${want.guest}-${want.framework}`,
  );
});

// Both signs have to be reachable, or the check is only exercising the easy half.
{
  const margins = poses.map((pose) => poseContact(scene, label, pose, {})?.margin ?? NaN);
  check(
    "the poses checked reach both signs",
    Math.max(...margins) > 0 && Math.min(...margins) < 0,
    `${Math.min(...margins).toFixed(4)} to ${Math.max(...margins).toFixed(4)}`,
  );
}

// --- the cell list agrees with looking at every point ------------------------
//
// The formula above could be right while the structure quietly missed a cell.
// This is the same reduction with no structure at all, over the framework
// replicated exactly as `contacts.ts` replicates it.
const guestSites = new Set(scene.guests.flatMap((guest) => guest.sites));
const matrix = scene.lattice.matrix;
const cartesian = (fractional) =>
  [0, 1, 2].map(
    (axis) =>
      fractional[0] * matrix[0][axis] + fractional[1] * matrix[1][axis] + fractional[2] * matrix[2][axis],
  );

const wall = [];
scene.sites.forEach((site, index) => {
  if (guestSites.has(index) || scene.contacts.radii[site.symbol] === undefined) return;
  const base = cartesian(site.fractional);
  for (const a of [-1, 0, 1])
    for (const b of [-1, 0, 1])
      for (const c of [-1, 0, 1]) {
        const offset = cartesian([a, b, c]);
        wall.push({ point: base.map((value, axis) => value + offset[axis]), symbol: site.symbol });
      }
});

function brute(pose) {
  const positions = guestPositions(scene, label, pose);
  const guest = scene.guests.find((entry) => entry.label === label);
  let best = Infinity;
  positions.forEach((position, atom) => {
    const symbol = scene.sites[guest.sites[atom]].symbol;
    for (const { point, symbol: other } of wall) {
      const distance = Math.hypot(
        point[0] - position[0],
        point[1] - position[1],
        point[2] - position[2],
      );
      const margin =
        distance - scene.contacts.scale * (scene.contacts.radii[symbol] + scene.contacts.radii[other]);
      if (margin < best) best = margin;
    }
  });
  return best;
}

// The last of these puts the guest most of a cell away, which is what makes the
// grid grow a shell rather than settling in the twenty-seven around it.
for (const shift of [
  [0, 0, 0],
  [1.5, -1.5, 0.5],
  [4, 0, 0],
  [0, 0, 7],
]) {
  const pose = { angles: [20, 40, -10], shift };
  const found = poseContact(scene, label, pose, {})?.margin ?? NaN;
  const want = brute(pose);
  check(
    `the cell list finds what a full scan finds, at offset ${shift.join(", ")}`,
    Math.abs(found - want) < TOLERANCE,
    `${found.toFixed(12)} against ${want.toFixed(12)}`,
  );
}

