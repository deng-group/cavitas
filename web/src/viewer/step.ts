import { cellOffset } from "../lib/math";
import type { CavityDocument, Mat3, RigidMoveDocument, SceneDocument, StepDocument, Vec3 } from "../types";
import { sitesOf } from "../document/sites";
import { envelopeOf } from "../document/context";

/**
 * A prepared frame list carries Python's molecule correspondence and continuous
 * coordinates. Both directions consume that result without a second distance
 * veto. Older, lazy or unrelated scenes retain the conservative site-order
 * fallback below; non-adjacent prepared members cut instead of skipping a path.
 */

/** How far an atom may be from its counterpart, in angstroms. Half a bond. */
const MATCH_TOLERANCE = 1.5;

/**
 * How far a cavity may be from its counterpart, as a share of its own radius.
 *
 * Half a bond is the atom's ceiling because half a bond is where an atom stops
 * being itself and starts being its neighbour. A cavity is four to ten times
 * that across, so the same number would refuse every real cavity that moved,
 * and the honest ceiling scales with the object: half its own radius, which is
 * the distance past which "the same void, moved" is a weaker claim than "the
 * void next door".
 */
const CAVITY_REACH = 0.5;

/** The smallest that ceiling gets, so a tiny cavity is not held to nothing. */
const CAVITY_FLOOR = 1.0;


/** How close two lattices must be, per matrix element, to be the same cell. */
const LATTICE_TOLERANCE = 1e-6;

/** A step between two members, and the positions that draw it. */
export interface MemberStep {
  step: StepDocument;
  turns?: RigidMoveDocument[];
  /**
   * Where the atoms start and end, when the step morphs.
   *
   * The end is the new member's own coordinates, exactly, because everything
   * else that reads this scene — the markers, the clearance, an export — is
   * written against the document and the step has to land on what they say.
   *
   * The start is not quite the old member's. It is the old position *in the
   * image nearest the destination*, which for every atom that stayed inside the
   * cell is the same number, and for one that crossed a face is the difference
   * between sliding two hundredths of an angstrom and flying a cell width
   * through the structure. A sequence has the same problem and answers it the
   * same way, by unwrapping along the minimum image before it is played; the
   * difference is that a sequence may keep the unwrapped coordinates afterwards
   * and a set may not, so the jump that atom makes is spent at the swap, where
   * the picture is changing anyway, rather than at the landing.
   */
  from: Vec3[];
  to: Vec3[];
  /**
   * The cavities the two members agree are the same void, and how far it moved.
   *
   * Keyed by the label the *new* member gives it, because that is the marker on
   * screen when the step lands. A cavity not in this list either was not there
   * before or could not be told apart from its neighbour, and it arrives rather
   * than sliding.
   */
  cavities: CavityMove[];
}

/** One cavity's journey across a step, as an offset from where it ends up. */
export interface CavityMove {
  label: string;
  previousLabel: string;
  /** Where it was, relative to where it is. Zero when the step has landed. */
  shift: Vec3;
  /** The radius it lands at, in angstroms. */
  radius: number;
  /** The radius it started at, which is the other member's answer for it. */
  was: number;
}

/**
 * How the step from one member to the next may be drawn.
 *
 * `before` and `after` are the two documents; `held` and `wanted` are where
 * their atoms actually are, which is not the same thing as where the documents
 * put them — a guest the panel has moved is drawn at the pose somebody left it
 * at, and it is the drawn positions a step has to run between.
 */
export function memberStep(
  before: SceneDocument,
  after: SceneDocument,
  held: readonly Vec3[],
  wanted: readonly Vec3[],
): MemberStep {
  if (before.selectionIndex !== undefined && after.selectionIndex !== undefined && before.selectionIndex !== after.selectionIndex) {
    if (Math.abs(before.selectionIndex - after.selectionIndex) !== 1) return cut(sitesOf(after).length, "non-adjacent frames");
    const note = after.selectionIndex > before.selectionIndex ? after.selectionCut : before.selectionCut;
    if (note) return cut(sitesOf(after).length, note);
  }
  const a = before.periodicContext, b = after.periodicContext;
  if (a && b && a.id === b.id && a.index !== b.index) {
    if (Math.abs(a.index - b.index) !== 1) return cut(sitesOf(after).length, "non-adjacent frames");
    const forward = b.index > a.index;
    const incoming = forward ? b.incoming : a.incoming;
    if (incoming) {
      const was = envelopeOf(a), now = envelopeOf(b);
      const previous = new Map(Array.from({ length: was.length }, (_none, site) => [was.track(site), site]));
      const target = new Map(Array.from({ length: now.length }, (_none, site) => [now.track(site), site]));
      const turns = forward ? incoming.turns : incoming.turns.map(turn => ({
        sites: turn.sites.map(site => target.get(was.track(site))!),
        quaternion: turn.quaternion.map((v, i) => i === 0 ? v : -v),
        start: turn.end, end: turn.start,
      }));
      return { step: incoming.step, turns,
        from: Array.from({ length: now.length }, (_none, site) => [...held[previous.get(now.track(site))!]] as Vec3),
        to: wanted.map(point => [...point] as Vec3),
        cavities: cavityMoves(before, after, after.lattice.matrix, after.lattice.inverse) };
    }
  }
  // Two frames of one run agree site for site whatever their cells: the atoms slide across a change of cell.
  const oneRun = before.selectionRun !== undefined && before.selectionRun === after.selectionRun;
  if (!oneRun && !sameLattice(before.lattice.matrix, after.lattice.matrix)) return cut(0, "lattice differs");
  const was = sitesOf(before), now = sitesOf(after);
  if (was.length !== now.length || held.length !== wanted.length) {
    return cut(
      sitesOf(after).length,
      `${was.length} sites against ${now.length}, and they do not agree site for site`,
    );
  }
  for (let site = 0; site < now.length; site += 1) {
    if (was.symbol(site) !== now.symbol(site)) {
      return cut(now.length, "the species do not agree site for site");
    }
  }

  const matrix = after.lattice.matrix;
  const inverse = after.lattice.inverse;
  const from: Vec3[] = [];
  const to: Vec3[] = [];
  let worst = 0;
  for (let site = 0; site < held.length; site += 1) {
    const travel = shortest(matrix, inverse, held[site], wanted[site]);
    const distance = Math.hypot(travel[0], travel[1], travel[2]);
    if (distance > MATCH_TOLERANCE) {
      return cut(
        sitesOf(after).length,
        `site ${site} moved ${distance.toFixed(2)} A, further than half a bond`,
      );
    }
    if (distance > worst) worst = distance;
    from.push([
      wanted[site][0] - travel[0],
      wanted[site][1] - travel[1],
      wanted[site][2] - travel[2],
    ]);
    to.push([...wanted[site]] as Vec3);
  }

  return {
    step: {
      rung: "identical",
      matched: to.length,
      arrived: 0,
      departed: 0,
      worst,
      note: "",
      describe: `given ${to.length}`,
    },
    from,
    to,
    cavities: cavityMoves(before, after, matrix, inverse),
  };
}

/**
 * Which void of one member is which void of the next.
 *
 * The two cavity lists come from two independent searches of two structures,
 * with labels assigned independently, so "A1" here and "A1" there are not the
 * same claim — and a marker that slid from one to the other on the strength of
 * a shared label would be drawing a correspondence nobody computed.
 *
 * **A pair is taken only where it is the only pair either of them has.** Each
 * cavity's candidates are those within half its own radius; a cavity with
 * exactly one candidate, which has exactly one candidate back, is matched, and
 * everything else is left to arrive. The published answer to this problem is a
 * min-weight bipartite assignment — it is what `correspondence.py` runs for
 * atoms, and what the multi-object-tracking literature runs for everything
 * else — and this is deliberately not that: an assignment *always* returns a
 * pairing, and the one case where the two differ is the one case where the
 * answer is in doubt. Refusing there costs a marker that fades instead of
 * sliding. Guessing there costs a picture of a void travelling somewhere it
 * never went, which is the thing this whole module exists to avoid.
 *
 * The radius takes no part in the test beyond setting the ceiling. Two
 * independent searches report a radius to about a tenth of an angstrom, so a
 * radius that differs is not evidence of anything — which is why it is not a
 * cost term here, as it would have to be under an assignment.
 */
export function cavityMoves(
  before: SceneDocument,
  after: SceneDocument,
  matrix: Mat3,
  inverse: Mat3,
): CavityMove[] {
  const held = before.cavities;
  const wanted = after.cavities;
  if (!held.length || !wanted.length) return [];
  if (before.selectionRun !== undefined && before.selectionRun === after.selectionRun) return followedMoves(held, wanted, matrix, inverse);

  const candidates = wanted.map((cavity) =>
    held
      .map((was, index) => ({ index, travel: shortest(matrix, inverse, was.cartesian, cavity.cartesian) }))
      .filter(({ index, travel }) => {
        const reach = Math.max(CAVITY_FLOOR, CAVITY_REACH * Math.min(held[index].radius, cavity.radius));
        return Math.hypot(travel[0], travel[1], travel[2]) <= reach;
      }),
  );
  // How many of the new cavities each old one is a candidate for, which is the
  // other half of "the only pair either of them has".
  const claimed = new Map<number, number>();
  for (const list of candidates) {
    for (const { index } of list) claimed.set(index, (claimed.get(index) ?? 0) + 1);
  }

  const moves: CavityMove[] = [];
  wanted.forEach((cavity, at) => {
    const list = candidates[at];
    if (list.length !== 1 || claimed.get(list[0].index) !== 1) return;
    const was = held[list[0].index];
    const { travel } = list[0];
    if (!cavity.label) return;
    moves.push({
      label: cavity.label,
      previousLabel: was.label || `#${was.index}`,
      shift: [-travel[0], -travel[1], -travel[2]],
      radius: cavity.radius,
      was: was.radius,
    });
  });
  return moves;
}

/**
 * Which void of one frame of a followed run is which void of the next: the track already said so, by name.
 *
 * A cavity carried keeps its label; a part of a split names its parent among `source`, and so does a merge each of
 * the cavities it joined, whichever of the two frames is nearer the reference. So a cavity travels from the one it
 * continues, a split's parts from the cavity they divide, and a merge's from the cavities it takes in; only a cavity
 * that opens or closes is left to arrive or leave.
 */
function followedMoves(held: CavityDocument[], wanted: CavityDocument[], matrix: Mat3, inverse: Mat3): CavityMove[] {
  const byLabel = new Map(held.map((cavity) => [cavity.label, cavity]));
  const moves: CavityMove[] = [];
  const move = (cavity: CavityDocument, was: CavityDocument) => {
    const travel = shortest(matrix, inverse, was.cartesian, cavity.cartesian);
    moves.push({ label: cavity.label, previousLabel: was.label, shift: [-travel[0], -travel[1], -travel[2]],
      radius: cavity.radius, was: was.radius });
  };
  for (const cavity of wanted) {
    const was = byLabel.get(cavity.label) ?? (cavity.source ?? []).map((label) => byLabel.get(label)).find(Boolean);
    if (was) {
      move(cavity, was);
      continue;
    }
    // Played back towards the reference, the frame left carries the names it came from.
    const parent = held.find((other) => other.source?.includes(cavity.label));
    if (parent) move(cavity, parent);
  }
  return moves;
}

/** Whether a step may be interpolated at all, which is the whole of the rule. */
export function stepMorphs(step: StepDocument | null): boolean {
  return Boolean(step && step.rung !== "none");
}

function cut(sites: number, note: string): MemberStep {
  return {
    step: {
      rung: "none",
      matched: 0,
      arrived: sites,
      departed: sites,
      worst: 0,
      note,
      describe: `cut · ${note}`,
    },
    from: [],
    to: [],
    cavities: [],
  };
}

function sameLattice(here: Mat3, there: Mat3): boolean {
  return here.every((row, index) =>
    row.every((value, axis) => Math.abs(value - there[index][axis]) <= LATTICE_TOLERANCE),
  );
}

/**
 * The shortest way from one position to another across a periodic cell.
 *
 * The rounded fractional offset is the answer for every cell whose vectors are
 * not badly skewed, and the twenty-six images around it are searched because
 * for one that is, it is not: a cell with a 30-degree angle has a nearer image
 * one step off the rounded one, and the whole point of the ceiling above is
 * that it is measured against the true minimum.
 */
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
