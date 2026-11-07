/**
 * The strips that make a multiple bond mark as one bond.
 *
 * A double or triple bond is drawn as parallel sticks, and a stencil written
 * from those sticks leaves the gaps between them unmarked -- so the edge, which
 * is drawn everywhere the stencil is not, runs a line down each gap and the
 * bond comes out as two or three separately outlined rods. The strips close the
 * stencil over the gaps while nothing is added to what is drawn.
 *
 * The arithmetic is pure, so it is checked here rather than in front of a
 * renderer. `scripts/silhouette.test.ts` is the other half of the same story.
 */

import { check } from "./harness";
import { laneGapRows, type BondRow } from "../src/viewer/rows";

const lane = (lateral: number, radius: number, span?: { from: number; to: number }): BondRow => ({
  start: 0,
  end: 1,
  offset: [0, 0, 0],
  endOffset: [0, 0, 0],
  radius,
  startColor: 0,
  endColor: 0,
  alpha: 1,
  lateral,
  ...span,
});

/** A triple bond as `orderedBondRows` expands it, at a stick radius of 0.35 A. */
const triple = [lane(-0.25, 0.1), lane(0, 0.1), lane(0.25, 0.1)];

check("a triple bond's two gaps are covered exactly", () => {
  const gaps = laneGapRows(triple);
  const covered = gaps.map((gap) => [gap.lateral! - gap.radius, gap.lateral! + gap.radius]);
  return (
    gaps.length === 2 &&
    covered.every(([near, far]) => Math.abs(far - near - 0.05) < 1e-9) &&
    Math.abs(covered[0][0] + 0.15) < 1e-9 &&
    Math.abs(covered[1][1] - 0.15) < 1e-9
  );
});

check("a strip is never wider than the gap it closes", () => {
  const gaps = laneGapRows([lane(-0.25, 0.1), lane(0.25, 0.1)]);
  return gaps.length === 1 && Math.abs(gaps[0].radius - 0.2) < 1e-9 && gaps[0].lateral === 0;
});

check("a single bond has no gap to close", () => laneGapRows([lane(0, 0.35)]).length === 0);

check("lanes that already touch are left alone", () =>
  laneGapRows([lane(-0.1, 0.1), lane(0.1, 0.1)]).length === 0);

check("lanes sharing no length are not bridged", () =>
  laneGapRows([lane(0, 0.1, { from: 0, to: 0.2 }), lane(0.5, 0.1, { from: 0.6, to: 1 })]).length === 0);

check("a strip spans only the length both lanes hold", () => {
  const gaps = laneGapRows([
    lane(0, 0.1, { from: 0, to: 1 }),
    lane(0.5, 0.1, { from: 0.24, to: 0.44 }),
  ]);
  return gaps.length === 1 && gaps[0].from === 0.24 && gaps[0].to === 0.44;
});
