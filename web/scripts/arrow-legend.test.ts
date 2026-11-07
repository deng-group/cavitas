/**
 * Where a legend stands against the drawn structure's box, in picture pixels:
 * a box from (100, 50) to (299, 249), a legend 40 by 20 CSS pixels at two
 * picture pixels each, a gap of 8.
 */

import { check } from "./harness";
import { legendCorner, type LegendCorner } from "../src/viewer/arrow-legend";

const drawn = { left: 100, top: 50, right: 299, bottom: 249 };
const at = (corner: LegendCorner, place: "inside" | "outside") => legendCorner({ corner, place, gap: 8, width: 40, height: 20 }, drawn, 2);

const expected: [LegendCorner, "inside" | "outside", [number, number]][] = [
  ["top-left", "inside", [116, 66]],
  ["top-right", "inside", [204, 66]],
  ["bottom-left", "inside", [116, 194]],
  ["bottom-right", "inside", [204, 194]],
  ["top-left", "outside", [4, 50]],
  ["top-right", "outside", [316, 50]],
  ["bottom-left", "outside", [4, 210]],
  ["bottom-right", "outside", [316, 210]],
];
for (const [corner, place, want] of expected) {
  const got = at(corner, place);
  check(`a legend ${place} at the ${corner} stands at ${want}`, got[0] === want[0] && got[1] === want[1], String(got));
}
