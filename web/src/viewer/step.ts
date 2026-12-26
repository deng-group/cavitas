import { shortest } from "../engine/periodic";
import type { Mat3, RigidMoveDocument, SceneDocument, StepDocument, Vec3 } from "../types";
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
        to: wanted.map(point => [...point] as Vec3) };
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
  };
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
  };
}

function sameLattice(here: Mat3, there: Mat3): boolean {
  return here.every((row, index) =>
    row.every((value, axis) => Math.abs(value - there[index][axis]) <= LATTICE_TOLERANCE),
  );
}

export { shortest } from "../engine/periodic";
