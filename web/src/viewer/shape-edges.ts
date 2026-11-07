import { kept, planeOf } from "./cut-plane";
import type { Cell, CellIndex, DeclinedDocument, SceneDocument, Settings, SitePoints, Vec3 } from "../types";
import { cellKey } from "../lib/cells";

import { add, cellOffset } from "../lib/math";
import { type Polyhedra } from "../document/polyhedra";
import { originOffset, siteHomes } from "./origin";

/**
 * What the scene draws beside its atoms, said in no renderer's vocabulary.
 *
 * Cavity markers, coordination polyhedra, the unit cell's own edges, the bonds
 * no single cell can close and the dashes of a contact the bonding rule
 * declined: five layers that used to be built by calling a library's
 * `addSphere` and `addCylinder` directly, so that every rule about *what* they
 * are — which copies of a cavity exist, how wide a rim stands past its fill,
 * how many dashes fit in a contact — was tangled up with the question of how to
 * hand a sphere to a particular renderer.
 *
 * They are separated here for the reason `viewer/drawn.ts` separates the atoms:
 * the rules are cavitas's and the drawing is not. Everything below returns
 * plain data. `viewer/gl/shapes.ts` turns it into instanced imposters; nothing
 * in this file knows that, and the tests that pin these rules no longer need a
 * renderer standing in to observe them.
 */

/** One dash of a declined contact and the gap after it, in angstroms. */
export const DASH_LENGTH = 0.16;

export const DASH_GAP = 0.12;

/** A declined contact is drawn at this fraction of a stick, and in this grey. */
export const DECLINED_WIDTH = 0.45;

export const DECLINED_COLOR = "#aeb4bd";

export const UNIT_CELL_EDGES = [
  [0, 1],
  [0, 2],
  [0, 3],
  [1, 4],
  [1, 5],
  [2, 4],
  [2, 6],
  [3, 5],
  [3, 6],
  [4, 7],
  [5, 7],
  [6, 7],
] as const;

/** One straight run of the lattice's own wire frame, at one cell's strength. */
/**
 * A cell edge as a solid bar rather than a hairline, in triangles.
 *
 * A GL line is one device pixel wide whatever the scene is, and `linewidth` is
 * ignored on every platform that matters, so a cell frame cannot be asked to
 * match anything measured in angstroms -- a guest's own edge, say. Four quads
 * around the segment can: the bar is `radius` angstroms from the axis in every
 * direction, so it is drawn at the width it is given, at the zoom the figure is
 * saved at, and it thins with distance the way the atoms beside it do.
 *
 * Square section and not round, because the material is unlit: a cylinder with
 * no shading is a rectangle, and eight triangles say the same thing as thirty-
 * two. The ends are left open for the same reason -- nothing can see into a bar
 * two hundredths of an angstrom across.
 *
 * Returns the triangles as a flat position buffer, 3 floats a vertex, 6
 * vertices a face, 4 faces a segment.
 */
export function edgeBars(edges: readonly EdgeSegment[], radius: number): Float32Array {
  const points = new Float32Array(edges.length * 4 * 6 * 3);
  let at = 0;
  const put = (x: number, y: number, z: number) => {
    points[at] = x;
    points[at + 1] = y;
    points[at + 2] = z;
    at += 3;
  };
  for (const edge of edges) {
    const [ax, ay, az] = edge.start;
    const [bx, by, bz] = edge.end;
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const span = Math.hypot(dx, dy, dz);
    if (span === 0) continue;
    const nx = dx / span;
    const ny = dy / span;
    const nz = dz / span;
    // Any vector not along the axis will do to start the frame from; the least
    // component of the axis is the one guaranteed not to be parallel to it.
    const least = Math.abs(nx) <= Math.abs(ny) && Math.abs(nx) <= Math.abs(nz)
      ? [1, 0, 0]
      : Math.abs(ny) <= Math.abs(nz)
        ? [0, 1, 0]
        : [0, 0, 1];
    let ux = ny * least[2] - nz * least[1];
    let uy = nz * least[0] - nx * least[2];
    let uz = nx * least[1] - ny * least[0];
    const un = Math.hypot(ux, uy, uz);
    ux = (ux / un) * radius;
    uy = (uy / un) * radius;
    uz = (uz / un) * radius;
    // The axis is a unit vector and `u` is already `radius` long, so their
    // cross product comes out at `radius` with no further scaling.
    const vx = ny * uz - nz * uy;
    const vy = nz * ux - nx * uz;
    const vz = nx * uy - ny * ux;
    const corners = [
      [ux + vx, uy + vy, uz + vz],
      [-ux + vx, -uy + vy, -uz + vz],
      [-ux - vx, -uy - vy, -uz - vz],
      [ux - vx, uy - vy, uz - vz],
    ];
    for (let face = 0; face < 4; face += 1) {
      const near = corners[face];
      const far = corners[(face + 1) % 4];
      const a = [ax + near[0], ay + near[1], az + near[2]];
      const b = [ax + far[0], ay + far[1], az + far[2]];
      const c = [bx + far[0], by + far[1], bz + far[2]];
      const d = [bx + near[0], by + near[1], bz + near[2]];
      put(a[0], a[1], a[2]);
      put(b[0], b[1], b[2]);
      put(c[0], c[1], c[2]);
      put(a[0], a[1], a[2]);
      put(c[0], c[1], c[2]);
      put(d[0], d[1], d[2]);
    }
  }
  return points.subarray(0, at);
}

export interface EdgeSegment {
  start: Vec3;
  end: Vec3;
  opacity: number;
}

/**
 * One stick the frame layer draws, named by the two sites it runs between.
 *
 * `from` and `to` cut it out of that span, which is how a broken line is drawn
 * without inventing world coordinates for each dash — and what lets the dashes
 * of a declined contact follow the atoms they measure while a sequence plays.
 */
export interface FrameStick {
  start: number;
  end: number;
  offset: Vec3;
  endOffset: Vec3;
  radius: number;
  color: string;
  opacity: number;
  guideSite?: number;
  guideOffset?: Vec3;
  lateral?: number;
  from: number;
  to: number;
}

/**
 * Where a site stands among the images, as `siteHomes` would say, for a caller that knows it without a list a site:
 * a points scene (`points/homes.ts`), where `siteHomes` held about a gigabyte at ten million sites.
 */
export type HomeOf = (site: number) => CellIndex | undefined;

/**
 * The scene's frame: the cell edges and the bonds no single cell can close.
 *
 * It is kept apart from the markers because it changes for different reasons —
 * which cells are drawn, and two toggles — and rebuilding it alongside every
 * cavity edit was most of what a colour drag was paying for.
 */
export function frameRows(
  document: SceneDocument,
  settings: Settings,
  cells: Cell[],
  positions: SitePoints,
  homeOf?: HomeOf,
): { edges: EdgeSegment[]; sticks: FrameStick[] } {
  const edges: EdgeSegment[] = [];
  const sticks: FrameStick[] = [];
  if (settings.showUnitCell) {
    const origin = originOffset(document.lattice.matrix, settings);
    for (const cell of cells) edges.push(...unitCellEdges(document, cell, origin));
  }
  // Pushed one at a time: spread, 42,206 declined contacts' dashes (a disordered box) overflowed the call stack.
  for (const dash of declinedDashes(document, settings, cells, positions, homeOf)) sticks.push(dash);
  return { edges, sticks };
}

export function unitCellEdges(document: SceneDocument, cell: Cell, origin: Vec3): EdgeSegment[] {
  const [a, b, c] = document.lattice.matrix;
  const first: Vec3 = [0, 0, 0];
  const corners: Vec3[] = [
    first,
    a,
    b,
    c,
    add(a, b),
    add(a, c),
    add(b, c),
    add(add(a, b), c),
  ].map((corner) => add(add(corner, cell.offset), origin));
  return UNIT_CELL_EDGES.map(([start, end]) => ({
    start: corners[start],
    end: corners[end],
    opacity: cell.opacity,
  }));
}

/**
 * How far past its cutoff a contact is, as the fraction the panel's band uses.
 *
 * Zero is a pair that reached its cutoff exactly. The cutoff travels with the
 * contact because the page holds no radius table and could not derive it.
 */
export function declinedBy(contact: DeclinedDocument): number {
  return contact.cutoff > 0 ? contact.length / contact.cutoff - 1 : 0;
}

/** The declined contacts this scene is drawing, nearest miss first. */
export function declinedShown(document: SceneDocument, settings: Settings): DeclinedDocument[] {
  if (!settings.showDeclinedBonds) return [];
  return (document.declined ?? []).filter(
    (contact) => declinedBy(contact) <= settings.declinedBondThreshold,
  );
}

/**
 * The contacts the bonding rule declined, drawn as dashes rather than as nothing.
 *
 * A cutoff is a cliff, and a picture that draws only what cleared it cannot say
 * which side of the cliff a pair fell on: a nickel-oxygen contact 11 mA past
 * its cutoff and a pair of atoms that were never near each other are both drawn
 * as empty space, and the octahedron that lost an arm looks like a square
 * pyramid somebody meant. The dashes are deliberately thinner than a stick and
 * grey rather than an element colour, because a declined contact is not a bond:
 * it joins no component, is no polyhedron vertex, and is drawn in this layer
 * alone.
 *
 * Each is drawn once per pair of drawn cells it reaches across, exactly as a
 * cross-boundary bond is, so a contact whose far atom stands in a cell nobody
 * is drawing is not dashed out into nothing.
 *
 * How many dashes fit is read off the reference frame and then left alone. The
 * count is the contact's identity — a run of five dashes stays five while the
 * atoms move — and re-solving it per frame would make a stationary picture
 * flicker between five and six as the pair breathed by a hundredth of an
 * angstrom.
 */
export function declinedDashes(
  document: SceneDocument,
  settings: Settings,
  cells: Cell[],
  positions: SitePoints,
  homeOf?: HomeOf,
): FrameStick[] {
  const shown = declinedShown(document, settings);
  if (!shown.length) return [];
  const byKey = new Map(cells.map((cell) => [cellKey(cell.index), cell]));
  const radius = settings.stickRadius * DECLINED_WIDTH;
  const sticks: FrameStick[] = [];
  const homes = homeOf ? null : siteHomes(document, settings);
  const home = (site: number): CellIndex => (homeOf ? homeOf(site) : homes?.[site]) ?? [0, 0, 0];
  const startHome = (contact: DeclinedDocument) => home(contact.start);
  const endHome = (contact: DeclinedDocument) => home(contact.end);
  // A dash to an atom the cut plane hides goes with it, as a bond does.
  const plane = planeOf(document.lattice, settings, cells);
  for (const contact of shown) {
    const image = contact.image ?? [0, 0, 0];
    const startShift = cellOffset(document.lattice.matrix, startHome(contact) as unknown as Vec3);
    const endShift = cellOffset(document.lattice.matrix, endHome(contact) as unknown as Vec3);
    for (const cell of cells) {
      // The far atom stands a hop from the near one's own image, which is the
      // drawn cell the far atom's own image lands it in.
      const target = cell.index.map(
        (value, axis) => value + image[axis] + startHome(contact)[axis] - endHome(contact)[axis],
      ) as [number, number, number];
      const other = byKey.get(cellKey(target));
      if (!other) continue;
      const startOffset = add(cell.offset, startShift);
      const endOffset = add(other.offset, endShift);
      const start = add(positions.at(contact.start)!, startOffset);
      const end = add(positions.at(contact.end)!, endOffset);
      if (plane && !(kept(plane, start) && kept(plane, end))) continue;
      const length = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
      if (length === 0) continue;
      const count = Math.max(2, Math.round(length / (DASH_LENGTH + DASH_GAP)));
      const dash = DASH_LENGTH / (DASH_LENGTH + DASH_GAP) / count;
      for (let index = 0; index < count; index += 1) {
        sticks.push({
          start: contact.start,
          end: contact.end,
          offset: startOffset,
          endOffset,
          radius,
          color: DECLINED_COLOR,
          opacity: Math.min(cell.opacity, other.opacity),
          from: index / count,
          to: index / count + dash,
        });
      }
    }
  }
  return sticks;
}

/**
 * What the drawn polyhedra are a claim about, or nothing when it is the plain one.
 *
 * A solid built from a contact the bonding rule declined is a weaker statement
 * than one built from bonds -- a cutoff is a cliff, and admitting a near miss is
 * exactly the licence that lets a distorted cell keep its octahedron. So the
 * panel says which rule built the hulls and how many corners came from a
 * refusal, because the two pictures look equally plausible and only one of them
 * is drawn from bonds alone.
 *
 * Silent for `bonds`, and for a scene written before the rule existed: there is
 * nothing to disclose when nothing was admitted.
 */
export function describePolyhedraRule(polyhedra: Polyhedra): string {
  if (!polyhedra.length) return "";
  const rule = polyhedra.rule(0) ?? "bonds";
  if (rule === "nearest") {
    return "Corners are the nearest neighbours of each centre, not its bonds: this solid says where the atoms are and nothing about what is bonded to what.";
  }
  if (rule !== "contacts") return "";
  let admittedCorners = 0;
  let nodes = 0;
  for (let solid = 0; solid < polyhedra.length; solid += 1) {
    const declined = polyhedra.declined(solid) ?? 0;
    admittedCorners += declined;
    if (declined > 0) nodes += 1;
  }
  if (!admittedCorners) return "";
  return (
    `${admittedCorners} ${admittedCorners === 1 ? "corner" : "corners"} on ${nodes} ` +
    `${nodes === 1 ? "node" : "nodes"} come from a contact the bonding rule declined, so those ` +
    "solids are drawn wider than the bonds alone would enclose. A declined contact gives a corner " +
    "and never a stick."
  );
}