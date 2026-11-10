import { cellOffset } from "../lib/math";
import type { Mat3, Vec3 } from "../types";

export function shortest(matrix: Mat3, inverse: Mat3, here: Vec3, there: Vec3): Vec3 {
  const direct: Vec3 = [there[0] - here[0], there[1] - here[1], there[2] - here[2]];
  const fractional = [0, 1, 2].map(
    (column) =>
      direct[0] * inverse[0][column] +
      direct[1] * inverse[1][column] +
      direct[2] * inverse[2][column],
  ) as Vec3;
  const nearest = fractional.map(Math.round) as Vec3;

  let best = direct;
  let shortestSquare = Infinity;
  for (let a = -1; a <= 1; a += 1) {
    for (let b = -1; b <= 1; b += 1) {
      for (let c = -1; c <= 1; c += 1) {
        const offset = cellOffset(matrix, [nearest[0] + a, nearest[1] + b, nearest[2] + c]);
        const candidate: Vec3 = [
          direct[0] - offset[0],
          direct[1] - offset[1],
          direct[2] - offset[2],
        ];
        const square =
          candidate[0] * candidate[0] + candidate[1] * candidate[1] + candidate[2] * candidate[2];
        if (square < shortestSquare) {
          shortestSquare = square;
          best = candidate;
        }
      }
    }
  }
  return best;
}
