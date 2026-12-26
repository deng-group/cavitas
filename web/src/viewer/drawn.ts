import type {
  AtomRadii,
  Cell,
  CellIndex,
  SceneDocument,
  Settings,
  SitePoints,
  Vec3,
} from "../types";
import { cellKey, drawnCells } from "../lib/cells";
import { cellOffset } from "../lib/math";
import { drawOpacity } from "../lib/draw-style";
import { covalentRadius, elementRadius } from "../lib/elements";
import { contextGroups, contextualDocument } from "./periodic-context";
import { sitesOf } from "../document/sites";
import { openingTimes } from "../lib/open-timing";

/**
 * What is drawn, said once, in terms no renderer appears in.
 *
 * This used to live inside `models.ts` and speak 3Dmol: it built the atom list,
 * then immediately handed it over as XYZ and wrote bonds onto the library's own
 * atom records. But which atoms exist, which cell each one stands in, and which
 * pairs are joined are all decisions the scene document makes — none of them is
 * a question about a renderer, and having them phrased as one is most of why
 * changing renderers is hard.
 *
 * **The grouping starts with four draw classes.** A cell is drawn one of two
 * ways — the cell under study at full strength, every other faded — and a guest
 * is drawn apart from the framework around it. Named parts add a third
 * component, so one atom or an arbitrary set can receive its own uniforms
 * without making the renderer learn a second selection mechanism. The ordinary
 * case still has four groups however far the structure is repeated, where the
 * obvious arrangement is two models per cell: fifty-four of them at a 3×3×3
 * repeat, each its own mesh, its own material and its own draw call.
 *
 * Cells are visited in the order `drawnCells` gives them and atoms appended in
 * that order, so what is drawn — and the order it is drawn in — is unchanged by
 * anything downstream.
 */

export interface Entry {
  site: number;
  offset: Vec3;
  image?: CellIndex;
  /** A whole-molecule image carried across a cell face. */
  periodic?: boolean;
  /** Added only to finish a bond leaving the drawn cells. */
  completion?: boolean;
  /** One of the central window's own atoms. */
  central?: boolean;
  /** Drawn only while the lattice box moves, around it: how far into the fog it stands there, by how far out (`viewer/fade.ts`). */
  around?: number;
}

/** One stick, as a pair of indices into its own group's entry list. */
export interface Stick {
  first: number;
  second: number;
  /** How far past its expected length the pair sits, which greys it. */
  strain: number;
  /** 1 single, 2 double, 3 triple, 4 aromatic/delocalized. */
  order: number;
  endEntry?: Entry;
}

export interface DrawnGroup {
  /** `central framework`, `image guest co2`, and the rest. */
  key: string;
  central: boolean;
  /** Supplemental periodic copies around a unit, styled independently of repeats. */
  context: boolean;
  guest: boolean;
  /** Which named part this group's atoms belong to, or undefined for none. */
  part?: string;
  /** A part's atoms drawn outside the one copy its edge goes round (`edge_copies="one"`): filled as the part, never outlined. */
  untraced?: boolean;
  entries: Entry[];
  sticks: Stick[];
  /** The rebuild an arriving atom came in with, or "out" for one leaving: see `viewer/fade.ts`. */
  fade?: string;
  /** Atoms around the lattice box, shown only while it moves (`viewer/fade.ts`). */
  around?: boolean;
  /** Bodies that travel, written anew as the run plays (`viewer/travelling.ts`). */
  travels?: boolean;
}

/**
 * Which part each site belongs to, as a lookup from site index to part name.
 *
 * Built once per scene rather than asked per atom per cell. Python has already
 * refused any overlap, so one name per site is the whole of it — there is no
 * priority to apply and no second claimant to arbitrate against.
 */
export function partOf(document: SceneDocument): Map<number, string> {
  const owner = new Map<number, string>();
  for (const part of document.parts ?? []) {
    for (const site of part.sites) owner.set(site, part.name);
  }
  return owner;
}

import { bondKey, partBonds } from "./bond-rule";
import { bondsOf } from "../document/bonds";
export { bondKey, partBonds };

/** Which drawn copy an atom belongs to, so a bond joins two atoms of one cell. */
function copyKey(offset: Vec3): string {
  return offset.map((value) => Math.round(value * 1000)).join(",");
}

/**
 * The atoms drawn for one cell, and the bonds that reach the ones it adds.
 *
 * A molecule crossing a face is repeated one cell over so it reads whole from
 * either side of that face. Where the neighbouring cell is itself drawn it
 * already carries the copy, so adding one there would draw the molecule twice.
 *
 * A framework is not repeated that way -- it is bonded to its own image, so no
 * image of it is whole -- and its bonds across a face are drawn between
 * neighbouring cells. At a 1x1x1 repeat there is no neighbouring cell to draw
 * them to, and every atom whose partner lies past a face was left looking
 * unbonded: a formate hydrogen floating beside the cell, an oxygen with no
 * carbon. So the atom at the far end of such a bond is drawn where the bond
 * reaches, which is what a crystallographic viewer does at a boundary -- VESTA
 * displays the atoms outside the cell that complete a bond, Mercury completes
 * the coordination sphere -- rather than inventing a stub that ends in nothing.
 *
 * `joins` names those bonds as pairs of entry indices, because neither end is
 * reachable from the site pair alone: the two atoms stand in different cells.
 */
export function cellEntries(
  document: SceneDocument,
  cell: Cell,
  drawn: Set<string>,
  completeBonds: boolean,
): { entries: Entry[]; joins: Stick[] } {
  const entries: Entry[] = Array.from({ length: sitesOf(document).length }, (_, index) => ({
    site: index,
    offset: cell.offset,
  }));
  for (const copy of document.copies) {
    const target = cell.index.map((value, axis) => value + copy.image[axis]) as Vec3;
    if (drawn.has(cellKey(target as [number, number, number]))) continue;
    const shift = cellOffset(document.lattice.matrix, copy.image as unknown as Vec3);
    const offset = cell.offset.map((value, axis) => value + shift[axis]) as Vec3;
    for (const site of copy.sites) entries.push({ site, offset, periodic: true });
  }

  const joins: Stick[] = [];
  const completions = new Map<string, number>();
  const complete = (
    site: number,
    image: CellIndex,
    anchor: number,
    strain: number,
    order: number,
  ): void => {
    const target = cell.index.map((value, axis) => value + image[axis]) as [number, number, number];
    if (drawn.has(cellKey(target))) return;
    const shift = cellOffset(document.lattice.matrix, image as unknown as Vec3);
    const offset = cell.offset.map((value, axis) => value + shift[axis]) as Vec3;
    const key = `${site} ${copyKey(offset)}`;
    let index = completions.get(key);
    if (index === undefined) {
      index = entries.length;
      entries.push({ site, offset, completion: true });
      completions.set(key, index);
    }
    joins.push({ first: anchor, second: index, strain, order });
  };
  const bonds = bondsOf(document);
  for (let bond = completeBonds ? bonds.inCell : bonds.length; bond < bonds.length; bond += 1) {
    const image = bonds.image(bond);
    const back = image.map((value) => -value) as unknown as CellIndex;
    complete(bonds.end(bond), image, bonds.start(bond), bonds.strain(bond), bonds.order(bond));
    complete(bonds.start(bond), back, bonds.end(bond), bonds.strain(bond), bonds.order(bond));
  }
  return { entries, joins };
}

/**
 * Every atom and every stick the scene draws, grouped by cell, guestness and
 * named part.
 *
 * The sticks of a group are resolved all the way down to pairs of that group's
 * own entry indices, so nothing downstream has to know that the same site is
 * drawn once per cell and again in each molecule copied across a face. A bond
 * whose two ends fall in different groups -- a guest bonded to the framework --
 * is not drawn, for the reason the groups exist: the two ends are drawn at
 * different opacities and a stick has only one.
 */
export function drawnGroups(
  document: SceneDocument,
  settings: Settings,
  frames?: Iterable<readonly Vec3[]>,
  cutAt?: SitePoints,
  compact = false,
): { groups: DrawnGroup[]; cells: Cell[] } {
  const source = document;
  document = contextualDocument(document);
  // A document new enough to be expected to carry bonds and not carrying any
  // is refused by name rather than drawn as a field of unbonded balls. Bonds
  // perceived by the page would be a guess: the criterion that gets a
  // metal-oxygen contact right lives in Python, with the radius tables it needs.
  if (!document.bonds && document.version >= 3) {
    throw new Error(
      `scene document version ${document.version} has no bonds; bonds perceived by the page would be a guess`,
    );
  }
  const cells = drawnCells(document.lattice, settings.repeat, settings.periodicOpacity);
  if (document.periodicContext) {
    const groups = contextGroups(document, settings, cells, frames, cutAt, compact);
    Object.assign(openingTimes(source), openingTimes(document));
    return { groups, cells };
  }
  const drawn = new Set(cells.map((cell) => cellKey(cell.index)));
  const guests = new Set(document.guestIndices);
  const owner = partOf(document);
  const namedBonds = partBonds(document);
  const groups = new Map<string, DrawnGroup>();

  // Which group an atom of this cell is drawn in: `central guest co2`, and the
  // rest. The part is the third component and the reason it is a component at
  // all: a group is the unit a material and its uniforms are made for, so a set
  // that wants its own ink wants its own group, and nothing below this line has
  // to learn a second way of asking which atoms wear what.
  const groupKey = (central: boolean, guest: boolean, part?: string): string =>
    `${central ? "central" : "image"} ${guest ? "guest" : "framework"}${part ? ` ${part}` : ""}`;

  for (const cell of cells) {
    const { entries, joins } = cellEntries(document, cell, drawn, settings.completeBondsAcrossFaces);
    // Where each entry landed, so a join written against this cell's numbering
    // still names the two atoms once they are grouped.
    const placed: { key: string; index: number }[] = [];
    // Every atom of this cell by the copy it stands in, across all groups, so a
    // bond can be resolved whether or not its two ends landed in the same one.
    // The same site is drawn once per cell and again in every molecule carried
    // across a face, so the copy has to be part of the key.
    const located = new Map<string, Map<number, { key: string; index: number }>>();

    for (const entry of entries) {
      const central = cell.central && !entry.periodic;
      const guest = guests.has(entry.site);
      const part = owner.get(entry.site);
      const key = groupKey(central, guest, part);
      const group =
        groups.get(key) ??
        ({
          key,
          central,
          context: false,
          guest,
          part,
          entries: [],
          sticks: [],
        } satisfies DrawnGroup);
      const at = { key, index: group.entries.length };
      placed.push(at);
      const copy =
        located.get(copyKey(entry.offset)) ?? new Map<number, { key: string; index: number }>();
      copy.set(entry.site, at);
      located.set(copyKey(entry.offset), copy);
      group.entries.push(entry);
      groups.set(key, group);
    }

    // Bonds inside one drawn copy, in the order the document wrote them.
    const bonds = bondsOf(document);
    for (const copy of located.values()) {
      for (let bond = 0; bond < bonds.inCell; bond += 1) {
        const first = bonds.start(bond);
        const second = bonds.end(bond);
        const start = copy.get(first);
        const end = copy.get(second);
        if (start === undefined || end === undefined) continue;
        const stick = stickOf(groups, start, end, namedBonds.get(bondKey(first, second)));
        if (stick === null) continue;
        groups.get(stick.key)?.sticks.push({
          ...stick.ends,
          strain: bonds.strain(bond),
          order: bonds.order(bond),
        });
      }
    }

    // Then the bonds that leave the cell entirely.
    for (const bond of joins) {
      const start = placed[bond.first];
      const end = placed[bond.second];
      const named = namedBonds.get(
        bondKey(entries[bond.first].site, entries[bond.second].site),
      );
      const stick = stickOf(groups, start, end, named);
      if (stick === null) continue;
      groups.get(stick.key)?.sticks.push({
        ...stick.ends,
        strain: bond.strain,
        order: bond.order,
      });
    }
  }

  return { groups: [...groups.values()], cells };
}

/**
 * Which group draws the stick between two atoms, and its two ends, or null for
 * no stick at all.
 *
 * Every bond the rule perceived is drawn. A part is appearance and never
 * chemistry (`cavitas/studio/parts.py`), so putting one atom of a bonded pair
 * into a part -- to give it a border -- must not take the bond away. When the
 * ends fall in different groups the stick is drawn by the end outside any
 * part, so the part's outline keeps to its own atoms and sticks and the bond
 * takes the rest of the scene's opacity and radius; between two parts, or a
 * bond named in a part, by the first end. The far end is carried as an entry,
 * because its index belongs to the other group.
 *
 * The one pair still left undrawn is a guest against a wall, which has always
 * been a contact rather than a bond; naming it in a part draws it.
 */
function stickOf(
  groups: Map<string, DrawnGroup>,
  start: { key: string; index: number },
  end: { key: string; index: number },
  named: string | undefined,
): { key: string; ends: { first: number; second: number; endEntry?: Entry } } | null {
  if (start.key === end.key) return { key: start.key, ends: { first: start.index, second: end.index } };
  const from = groups.get(start.key)!;
  const to = groups.get(end.key)!;
  if (from.guest !== to.guest && named === undefined) return null;
  const [owner, other] = named === undefined && from.part && !to.part ? [end, start] : [start, end];
  const far = groups.get(other.key)!.entries[other.index];
  return { key: owner.key, ends: { first: owner.index, second: other.index, endEntry: far } };
}

/** The alpha shared by every atom in one group.
 *
 * A repeat recedes from its source unit through the neighbouring-cell values.
 * Context has its own scene-wide multiplier, while guest context and explicit
 * part overrides retain their selective periodic multiplier too.
 */
export function groupOpacity(
  settings: Settings,
  document: SceneDocument,
  group: Pick<DrawnGroup, "central" | "context" | "guest" | "part">,
): number {
  return drawOpacity(settings, document, group);
}

/**
 * The radius one atom is drawn at, in angstrom, under one reading of the scene.
 *
 * Exported rather than folded into `atomRows`, because three places have to
 * agree about it and two of them do not draw anything: the camera fits the
 * scene from the sizes it is about to put on screen, and the panel prints them
 * back. A rule kept in three copies is a rule that will be changed in one, and
 * the visible failure is a scene framed for atoms twice the size of the ones
 * actually drawn.
 *
 * **The sphere is never thinner than the stick.** A stick has no caps -- it
 * always ends inside the two atoms it joins, which are drawn over the top of it
 * -- so a sphere scaled below the stick's own radius would let the cylinder out
 * through both ends, and a scale of zero would leave a lattice of open pipes.
 * Taking the larger of the two closes every joint, and it is also the whole of
 * how a licorice drawing is expressed: the spheres are asked for nothing and the
 * sticks cap themselves.
 */
export function atomRadius(
  symbol: string,
  radii: AtomRadii,
  scale: number,
  stickRadius: number,
): number {
  const table = radii === "covalent" ? covalentRadius : elementRadius;
  return Math.max(table(symbol) * scale, stickRadius);
}

/**
 * The centroid of the primary atoms drawn at full opacity.
 *
 * The orientation gizmo is a control for the subject, not for its supplemental
 * boundary copies. Drawn entries are used rather than cell sites so molecules
 * copied across a periodic face contribute exactly where they are actually
 * drawn, and an atom brought in only to finish a bond is left out: it is
 * scaffolding for a stick rather than part of the subject, and counting it would
 * drag the pivot outside the cell. If every primary group is translucent there
 * is no opaque subject to name, and callers can retain the camera's existing pivot.
 */
export function opaqueCenter(
  groups: readonly DrawnGroup[],
  positions: SitePoints,
  settings: Settings,
  document: SceneDocument,
): Vec3 | null {
  const total: Vec3 = [0, 0, 0];
  let count = 0;
  for (const group of groups) {
    if (groupOpacity(settings, document, group) < 1) continue;
    for (const entry of group.entries) {
      if (entry.completion) continue;
      const position = positions.at(entry.site);
      if (!position) continue;
      for (let axis = 0; axis < 3; axis += 1) total[axis] += position[axis] + entry.offset[axis];
      count += 1;
    }
  }
  return count ? [total[0] / count, total[1] / count, total[2] / count] : null;
}
