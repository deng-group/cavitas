/** Which mark of one scene is which mark of the next, for a step between two scenes that carries them across. */
import type { Mat3, Vec3 } from "../types";
import type { Mark } from "./scene-layers";
import { shortest } from "./periodic";

/** How far a mark may be from its counterpart, as a share of its own radius: past half of it, "the same one, moved" is a weaker claim than "the one next door". */
const REACH = 0.5;
/** The smallest that ceiling gets, in Å, so a tiny mark is not held to nothing. */
const FLOOR = 1.0;

/** One mark's journey across a step, as an offset from where it ends up. */
export interface MarkMove {
  name: string;
  /** What it went by before; `#` and its place in the list where it had no name. */
  before: string;
  /** Where it was, relative to where it is. */
  shift: Vec3;
  radius: number;
  /** The radius it started at. */
  was: number;
}

export interface MoveGround { matrix: Mat3; inverse: Mat3; /** Both scenes are frames of one run whose marks were followed by name. */ oneRun: boolean }

/**
 * The marks of two scenes come from two independent answers, named independently, so a shared name is no correspondence.
 * **A pair is taken only where it is the only pair either of them has**; the rest are left to arrive or leave. An
 * assignment always returns a pairing, and the one case where the two differ is the one where the answer is in doubt.
 */
export function markMoves(held: readonly Mark[], wanted: readonly Mark[], { matrix, inverse, oneRun }: MoveGround): MarkMove[] {
  if (!held.length || !wanted.length) return [];
  if (oneRun) return followedMoves(held, wanted, matrix, inverse);
  const candidates = wanted.map((mark) =>
    held
      .map((was, index) => ({ index, travel: shortest(matrix, inverse, was.center, mark.center) }))
      .filter(({ index, travel }) => Math.hypot(travel[0], travel[1], travel[2]) <= Math.max(FLOOR, REACH * Math.min(held[index].radius, mark.radius))),
  );
  const claimed = new Map<number, number>();
  for (const list of candidates) for (const { index } of list) claimed.set(index, (claimed.get(index) ?? 0) + 1);
  const moves: MarkMove[] = [];
  wanted.forEach((mark, at) => {
    const list = candidates[at];
    if (!mark.name || list.length !== 1 || claimed.get(list[0].index) !== 1) return;
    moves.push(moveOf(mark, held[list[0].index], list[0].travel, held[list[0].index].name || `#${list[0].index}`));
  });
  return moves;
}

const moveOf = (mark: Mark, was: Mark, travel: readonly number[], before: string): MarkMove =>
  ({ name: mark.name, before, shift: [-travel[0], -travel[1], -travel[2]], radius: mark.radius, was: was.radius });

/**
 * One frame of a followed run and the next: a mark carried keeps its name, a part of a split names its parent among
 * `source`, and so does a merge each of those it joined, whichever of the two frames is nearer the reference. Only one that
 * opens or closes is left to arrive or leave.
 */
function followedMoves(held: readonly Mark[], wanted: readonly Mark[], matrix: Mat3, inverse: Mat3): MarkMove[] {
  const byName = new Map(held.map((mark) => [mark.name, mark]));
  const moves: MarkMove[] = [];
  for (const mark of wanted) {
    const was = byName.get(mark.name) ?? (mark.source ?? []).map((name) => byName.get(name)).find(Boolean)
      // Played back towards the reference, the frame left carries the names it came from.
      ?? held.find((other) => other.source?.includes(mark.name));
    if (was) moves.push(moveOf(mark, was, shortest(matrix, inverse, was.center, mark.center), was.name));
  }
  return moves;
}
