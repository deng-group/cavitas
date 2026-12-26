import type { CellIndex, SceneDocument, Settings, Vec3 } from "../types";
import { cellOffset } from "../lib/math";
import { elementColorValue } from "../lib/colors";
import { drawStyleFor, partColor } from "../lib/draw-style";
import { sitesOf } from "../document/sites";
import { bondsOf } from "../document/bonds";
import { atomRadius, type DrawnGroup, type Entry, type Stick } from "./drawn";
import { entryReader, walkEntries } from "./compact-entries";
import { walkSticks } from "./compact-sticks";

/**
 * The rows a draw group is drawn with: what `viewer/drawn.ts` decided is drawn,
 * sized and coloured, as the numbers a renderer reads.
 *
 * **A group's rows are walked, not kept.** A row is a dozen numbers, and as an
 * object each they were most of what a large scene held while it loaded, every
 * one alive until the last was packed. Walked, each row is written straight into the texels that
 * draw it (`gl/instances.ts`) and the bricks that plan it (`gl/detail.ts`), and
 * nothing of it outlives the walk.
 */
export interface Rows<Row> {
  readonly length: number;
  /** Hands every row in one object, filled anew: a reader that keeps a row copies it (`listed`). */
  forEach(take: (row: Row, at: number) => void): void;
}

/**
 * A value of an element's symbol, worked out once and not once a row: the tables
 * are read by spelling, and spelling a symbol builds strings.
 */
function bySymbol<Value>(of: (symbol: string) => Value): (symbol: string) => Value {
  const known = new Map<string, Value>();
  return (symbol) => {
    let value = known.get(symbol);
    if (value === undefined) known.set(symbol, (value = of(symbol)));
    return value;
  };
}

/** Rows as objects of their own, for a reader that holds on to a few. An array is `Rows` already. */
export function listed<Row extends object>(rows: Rows<Row>): Row[] {
  const list: Row[] = [];
  rows.forEach((row) => list.push({ ...row }));
  return list;
}

/**
 * One drawn atom, as the numbers a renderer needs and nothing more.
 *
 * It carries the *index* of its site rather than a position, plus the constant
 * lattice offset of the cell it is drawn in. `gl/positions.ts` argues why at
 * length; the consequence here is that this row is written once and is not
 * touched again by a new frame, a tween, or a whole trajectory playing.
 *
 * The sphere is given an outright radius rather than a scale applied to some
 * renderer's own table. Libraries in this space ship Bondi 1964 — fifty-four
 * elements, and a flat 1.5 A for every metal Bondi never tabulated — so a
 * zirconium node and a titanium one came out the same size as each other and
 * smaller than the oxygen around them. `lib/elements.ts` says why that is the
 * wrong table for this scene. A scale is therefore a fraction of a radius this
 * app knows, and 1.00 means the van der Waals radius for every element.
 */
export interface AtomRow {
  site: number;
  offset: readonly [number, number, number];
  radius: number;
  color: number;
  alpha: number;
  /** How far towards the background it is drawn (`gl/imposters.ts` VEIL): an atom around a moving box. */
  veil?: number;
  sectors?: { fraction: number; color: number }[];
}

/**
 * One drawn stick: two site indices, and two offsets for a bond whose far end
 * stands in a neighbouring cell.
 *
 * `from` and `to` cut the instance out of the span between the two sites, which
 * is how a broken line is drawn without inventing world coordinates for each
 * dash. A whole bond is 0 to 1 and pays nothing for the generality.
 */
export interface BondRow {
  start: number;
  end: number;
  offset: readonly [number, number, number];
  endOffset: readonly [number, number, number];
  radius: number;
  startColor: number;
  endColor: number;
  alpha: number;
  /** As an atom row's: the more fogged of its two ends. */
  veil?: number;
  /** A third atom that fixes the molecular plane for parallel sticks. */
  guideSite?: number;
  guideOffset?: readonly [number, number, number];
  /** Signed displacement from the bond axis, in angstroms. */
  lateral?: number;
  from?: number;
  to?: number;
  /** The radius of the atom this stick starts inside, and of the one it ends inside; 0 or absent where there is none. */
  startCover?: number;
  endCover?: number;
}

/** Grey, for a pair drawn further apart than the bond between them should be. */
export const STRETCHED_BOND = 0x9aa0a8;

interface BondNeighbour {
  site: number;
  image: CellIndex;
  order: number;
}

/**
 * The bonds at each site that ends a laned bond, in the order the document
 * lists them, built once per document: a bond as its index from its start and
 * as `~index` from its end. Scanning every bond for every bond drawn made a
 * 10,000-atom scene slow to build, and a table of every site's neighbours was
 * held at a million sites when only a run's CO2 was laned.
 */
const neighbourIndex = new WeakMap<SceneDocument, Map<number, number[]>>();

function neighboursOf(document: SceneDocument, site: number): BondNeighbour[] {
  const bonds = bondsOf(document);
  let index = neighbourIndex.get(document);
  if (!index) {
    const lanedEnd = new Uint8Array(sitesOf(document).length);
    for (let bond = 0; bond < bonds.length; bond += 1) {
      if (bonds.legacy(bond) || !laned(bonds.order(bond))) continue;
      lanedEnd[bonds.start(bond)] = 1;
      lanedEnd[bonds.end(bond)] = 1;
    }
    const built = new Map<number, number[]>();
    const add = (at: number, entry: number) => {
      if (!lanedEnd[at]) return;
      const list = built.get(at);
      if (list) list.push(entry);
      else built.set(at, [entry]);
    };
    for (let bond = 0; bond < bonds.length; bond += 1) {
      // A bare pair from a scene older than bond records names no order.
      if (bonds.legacy(bond)) continue;
      add(bonds.start(bond), bond);
      add(bonds.end(bond), ~bond);
    }
    neighbourIndex.set(document, built);
    index = built;
  }
  return (index.get(site) ?? []).map((entry) => {
    const bond = entry < 0 ? ~entry : entry;
    const image = bonds.image(bond);
    const order = bonds.order(bond);
    return entry < 0
      ? { site: bonds.start(bond), image: image.map((value) => -value) as CellIndex, order }
      : { site: bonds.end(bond), image, order };
  });
}

function shifted(offset: readonly number[], shift: readonly number[]): Vec3 {
  return offset.map((value, axis) => value + shift[axis]) as Vec3;
}

function sameOffset(left: readonly number[], right: readonly number[]): boolean {
  return left.every((value, axis) => Math.abs(value - right[axis]) < 1e-7);
}

function otherNeighbours(
  document: SceneDocument,
  site: number,
  offset: readonly number[],
  otherSite: number,
  otherOffset: readonly number[],
): { candidate: BondNeighbour; offset: Vec3 }[] {
  return neighboursOf(document, site)
    .map((candidate) => ({
      candidate,
      offset: shifted(offset, cellOffset(document.lattice.matrix, candidate.image as Vec3)),
    }))
    .filter(({ candidate, offset: candidateOffset }) =>
      candidate.site !== otherSite || !sameOffset(candidateOffset, otherOffset),
    );
}

function rowGuide(
  document: SceneDocument,
  row: Pick<BondRow, "start" | "end" | "offset" | "endOffset">,
): { site?: number; offset?: Vec3; aromaticBoth: boolean } {
  const first = otherNeighbours(document, row.start, row.offset, row.end, row.endOffset);
  const second = otherNeighbours(document, row.end, row.endOffset, row.start, row.offset);
  const candidates = [...first, ...second].sort((left, right) => {
    const leftRank = left.candidate.order === 4 ? 100 : left.candidate.order * 10;
    const rightRank = right.candidate.order === 4 ? 100 : right.candidate.order * 10;
    return rightRank - leftRank || left.candidate.site - right.candidate.site ||
      left.candidate.image.join(",").localeCompare(right.candidate.image.join(","));
  });
  const chosen = candidates[0];
  return {
    ...(chosen ? { site: chosen.candidate.site, offset: chosen.offset } : {}),
    aromaticBoth:
      first.some(({ candidate }) => candidate.order === 4) &&
      second.some(({ candidate }) => candidate.order === 4),
  };
}

/**
 * Expand one chemical bond into the PyMOL-style sticks that display its order.
 *
 * A single bond is its own one lane, the row itself: a guide only turns lanes
 * set off the axis, and finding one for every single bond held about 400 bytes
 * a site of neighbour lists and copies at a million sites.
 */
export function orderedBondRows(
  document: SceneDocument,
  row: BondRow,
  order: number,
): BondRow[] {
  if (!laned(order)) {
    row.lateral = 0;
    return [row];
  }
  const guide = rowGuide(document, row);
  const guided = (values: Partial<BondRow>): BondRow => ({
    ...row,
    ...(guide.site === undefined ? {} : { guideSite: guide.site, guideOffset: guide.offset }),
    ...values,
  });
  if (order === 2) {
    const laneRadius = row.radius / 2.5;
    const separation = laneRadius * 1.5;
    return [guided({ radius: laneRadius, lateral: -separation }), guided({ radius: laneRadius, lateral: separation })];
  }
  if (order === 3) {
    const laneRadius = row.radius / 3.5;
    const separation = laneRadius * 2.5;
    return [
      guided({ radius: laneRadius, lateral: -separation }),
      guided({ radius: laneRadius, lateral: 0 }),
      guided({ radius: laneRadius, lateral: separation }),
    ];
  }
  const laneRadius = row.radius / 2.5;
  const separation = laneRadius * 1.5;
  const sides = guide.aromaticBoth ? [-separation, separation] : [-separation];
  return [
    guided({ radius: laneRadius, lateral: 0 }),
    ...sides.flatMap((lateral) => [
      guided({
        radius: laneRadius,
        lateral,
        from: 0.24,
        to: 0.44,
        endColor: row.startColor,
      }),
      guided({
        radius: laneRadius,
        lateral,
        from: 0.56,
        to: 0.76,
        startColor: row.endColor,
      }),
    ]),
  ];
}

/** Whether a bond of this order is drawn as more than one stick. */
function laned(order: number): boolean {
  return order === 2 || order === 3 || order === 4;
}

function cross(left: Vec3, right: Vec3): Vec3 {
  return [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function norm(value: Vec3): number {
  return Math.hypot(...value);
}

/**
 * Whether a neighbour is far enough off the axis to say which plane a bond
 * lies in. The sine of the angle, not the cross product's length: the hydrogen
 * of an acetylene is a tenth of a degree off its own triple bond, which clears
 * any absolute threshold while the plane it names is made of rounding error.
 */
const GUIDE_OFF_AXIS = 0.1;

function offAxis(axis: Vec3, toward: Vec3): boolean {
  const reach = norm(axis) * norm(toward);
  return reach > 1e-12 && norm(cross(axis, toward)) / reach > GUIDE_OFF_AXIS;
}

function sideVector(start: Vec3, end: Vec3, guide?: Vec3): Vec3 {
  const axis = end.map((value, at) => value - start[at]) as Vec3;
  if (norm(axis) < 1e-12) return [0, 0, 0];
  let toward = guide && offAxis(axis, guide.map((value, at) => value - start[at]) as Vec3)
    ? guide.map((value, at) => value - start[at]) as Vec3
    : [axis[0], axis[1], -axis[2]] as Vec3;
  let normal = cross(axis, toward);
  if (norm(normal) < 1e-12) {
    toward = [axis[1], axis[2], axis[0]];
    normal = cross(axis, toward);
  }
  const side = cross(axis, normal);
  const length = norm(side);
  return length < 1e-12 ? [0, 0, 0] : side.map((value) => value / length) as Vec3;
}

/** Resolve a row to world-space endpoints for model export and numeric tests. */
export function positionedBondRow(
  row: BondRow,
  positions: readonly Vec3[],
): { start: Vec3; end: Vec3 } {
  let start = shifted(positions[row.start], row.offset);
  let end = shifted(positions[row.end], row.endOffset);
  const guide = row.guideSite === undefined
    ? undefined
    : shifted(positions[row.guideSite], row.guideOffset ?? row.offset);
  const side = sideVector(start, end, guide);
  const lateral = row.lateral ?? 0;
  start = start.map((value, axis) => value + side[axis] * lateral) as Vec3;
  end = end.map((value, axis) => value + side[axis] * lateral) as Vec3;
  const wholeStart = start;
  const delta = end.map((value, axis) => value - wholeStart[axis]) as Vec3;
  start = wholeStart.map((value, axis) => value + delta[axis] * (row.from ?? 0)) as Vec3;
  end = wholeStart.map((value, axis) => value + delta[axis] * (row.to ?? 1)) as Vec3;
  return { start, end };
}

/** The atoms of one group, sized and coloured as the settings ask: one row an entry, in its order. */
export function atomRows(
  group: DrawnGroup,
  document: SceneDocument,
  settings: Settings,
): Rows<AtomRow> {
  const { radii, scale, stick } = drawStyleFor(settings, document, group);
  const sites = sitesOf(document);
  const radiusOf = bySymbol((symbol) => atomRadius(symbol, radii, scale, stick));
  // The palette is cavitas's own and the same one Python writes a model
  // from, so a polyhedron and the atom at the middle of it cannot come out
  // different colours. See `lib/colors.ts`.
  const own = partColor(document, group.part);
  const colorOf = own === undefined
    ? bySymbol((symbol) => elementColorValue(symbol, settings.saturation))
    : () => own;
  const mixed = own === undefined ? document.mixedSites : undefined;
  const row: AtomRow = { site: 0, offset: [0, 0, 0], radius: 0, color: 0, alpha: 1, veil: 0 };
  return {
    get length() { return group.entries.length; },
    forEach(take) {
      walkEntries(group.entries, (entry, at) => {
        row.site = entry.site;
        row.offset = entry.offset;
        row.radius = radiusOf(sites.symbol(entry.site));
        row.color = colorOf(sites.symbol(entry.site));
        row.veil = entry.around ?? 0;
        if (mixed) {
          const occupancy = mixed[entry.site];
          row.sectors = occupancy ? occupancySectors(occupancy, settings.saturation) : undefined;
        }
        take(row, at);
      });
    },
  };
}

export function occupancySectors(
  occupancy: readonly { symbol: string; fraction: number }[],
  saturation: number,
): { fraction: number; color: number }[] {
  const sectors = occupancy.filter((part) => part.fraction > 0).map((part) => ({
    fraction: part.fraction,
    color: elementColorValue(part.symbol, saturation),
  }));
  const vacant = 1 - sectors.reduce((sum, part) => sum + part.fraction, 0);
  if (vacant > 1e-6) sectors.push({ fraction: vacant, color: 0xffffff });
  return sectors;
}

/**
 * The strips lying between a multiple bond's sticks, so it marks as one bond.
 *
 * A double or triple bond is drawn as parallel sticks, and an edge cut from
 * those sticks runs a line down every gap between them: the bond comes out as
 * two or three separately outlined rods instead of one bond drawn with its
 * order. The mark is where that is answered, because the mark is already the
 * place a silhouette is assembled out of the pieces that make it -- the same
 * reason an edge follows a molecule rather than each of its atoms.
 *
 * A gap is filled by the narrowest stick that covers it, and never by widening
 * the bond into one fat cylinder. A stick's radius is what it projects from
 * every direction, so the fat one would stand the ink off the sticks as a halo
 * wherever the lanes were seen edge-on -- exactly the views where a double bond
 * looks like a single one and has least to spare.
 */
export function laneGapRows(lanes: readonly BondRow[]): BondRow[] {
  const sorted = [...lanes].sort((left, right) => (left.lateral ?? 0) - (right.lateral ?? 0));
  const gaps: BondRow[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const before = sorted[index - 1];
    const after = sorted[index];
    const near = (before.lateral ?? 0) + before.radius;
    const far = (after.lateral ?? 0) - after.radius;
    // Lanes that already touch have nothing between them, and lanes that share
    // no length -- an aromatic's centre stick and one of its dashes -- have
    // nothing between them either, whatever their lateral offsets say.
    if (far <= near) continue;
    const from = Math.max(before.from ?? 0, after.from ?? 0);
    const to = Math.min(before.to ?? 1, after.to ?? 1);
    if (to <= from) continue;
    gaps.push({ ...after, lateral: (near + far) / 2, radius: (far - near) / 2, from, to });
  }
  return gaps;
}

/**
 * The sticks of one group, in the two colours of the atoms they join.
 *
 * `sealed` adds the strips between a multiple bond's lanes. They are for the
 * stencil and for nothing else: drawn, they would fill in the gaps that say the
 * bond has an order.
 */
export function bondRows(
  group: DrawnGroup,
  document: SceneDocument,
  settings: Settings,
  sealed = false,
  groupOf?: (entry: Entry) => DrawnGroup | undefined,
): Rows<BondRow> {
  const { radii, scale, stick: radius } = drawStyleFor(settings, document, group);
  const sites = sitesOf(document);
  const coverOf = bySymbol((symbol) => atomRadius(symbol, radii, scale, radius));
  const cover = (site: number): number => coverOf(sites.symbol(site));
  const elementOf = bySymbol((symbol) => elementColorValue(symbol, settings.saturation));
  const own = partColor(document, group.part);
  // An end drawn by another group is buried in that group's atom, sized as
  // that group sizes it.
  const coverIn = (owner: DrawnGroup | undefined, site: number): number => {
    if (!owner) return 0;
    const style = drawStyleFor(settings, document, owner);
    return atomRadius(sites.symbol(site), style.radii, style.scale, style.stick);
  };
  const row: BondRow = {
    start: 0, end: 0, offset: [0, 0, 0], endOffset: [0, 0, 0], radius, startColor: 0, endColor: 0, alpha: 1,
    veil: 0, startCover: 0, endCover: 0, lateral: 0,
  };
  // A travelling group's atoms are listed anew as the run plays, so what reads them is made with the list.
  let read = { entries: group.entries, first: entryReader(group.entries), second: entryReader(group.entries) };
  /** One stick as one row, which is the whole of a single bond and what a multiple one's lanes are cut from. */
  const stickRow = (stick: Stick): BondRow => {
    if (read.entries !== group.entries) read = { entries: group.entries, first: entryReader(group.entries), second: entryReader(group.entries) };
    const first = read.first(stick.first);
    const second = stick.endEntry ?? read.second(stick.second);
    const stretched = stick.strain > settings.stretchedBondThreshold;
    row.start = first.site;
    row.end = second.site;
    row.offset = first.offset;
    row.endOffset = second.offset;
    const endOwn = stick.endEntry ? partColor(document, groupOf?.(stick.endEntry)?.part) : own;
    row.startColor = stretched ? STRETCHED_BOND : own ?? elementOf(sites.symbol(first.site));
    row.endColor = stretched ? STRETCHED_BOND : endOwn ?? elementOf(sites.symbol(second.site));
    row.veil = Math.max(first.around ?? 0, second.around ?? 0);
    // What of the stick is inside either atom is never drawn, whatever the
    // atom's opacity (`cylinderMaterial`).
    row.startCover = cover(first.site);
    row.endCover = stick.endEntry ? coverIn(groupOf?.(stick.endEntry), second.site) : cover(second.site);
    return row;
  };
  const lanes = (stick: Stick): BondRow[] => {
    const drawn = orderedBondRows(document, stickRow(stick), stick.order);
    return sealed ? [...drawn, ...laneGapRows(drawn)] : drawn;
  };
  // No sticks at all rather than sticks of no width. A zero-radius instance is
  // discarded by the shader, but the contour pass widens whatever it is given,
  // so a stick turned off would come back as a thread wherever the outline is
  // on. Handing back nothing leaves the mesh unbuilt; see `gl/scene.ts`.
  const sticks = radius > 0 ? group.sticks : [];
  let length = 0;
  walkSticks(sticks, (stick) => { length += laned(stick.order) ? lanes(stick).length : 1; });
  return {
    length,
    forEach(take) {
      let at = 0;
      walkSticks(sticks, (stick) => {
        if (!laned(stick.order)) take(stickRow(stick), at++);
        else for (const lane of lanes(stick)) take(lane, at++);
      });
    },
  };
}
