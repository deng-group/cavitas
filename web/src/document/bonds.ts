/**
 * The one way the page reads a scene's bonds, whatever form they arrived in.
 *
 * A document's bonds inside one cell are records (`BondDocument[]`, every
 * scene written before version 10 and every small one) or a `BondTable` of
 * columns (a large scene); its cross-cell bonds are always records. `bondsOf`
 * numbers them as one list, the cell's bonds first and then the cross bonds,
 * in the order the document wrote them, so code that keeps a bond keeps its
 * number rather than an object. A very old document wrote a bond as a bare
 * `[start, end]`; it reads as an unstrained single bond, and `legacy` says so.
 */
import type { BondDocument, BondTable, CellIndex, CrossBondDocument, CrossBondTable, SceneDocument } from "../types";

export interface Bonds {
  /** Every bond, the cell's and then the cross bonds. */
  readonly length: number;
  /** How many of them are the cell's own, before the cross bonds. */
  readonly inCell: number;
  start(bond: number): number;
  end(bond: number): number;
  strain(bond: number): number;
  order(bond: number): number;
  /** The hop to the second atom's cell: no hop for a bond of the cell. */
  image(bond: number): CellIndex;
  /** Written as a bare pair by a scene older than bond records. */
  legacy(bond: number): boolean;
}

const UNMOVED: CellIndex = [0, 0, 0];
const known = new WeakMap<object, Map<object, Bonds>>();

export function bondsOf(document: Pick<SceneDocument, "bonds" | "crossBonds">): Bonds {
  const own = document.bonds ?? EMPTY;
  const cross = document.crossBonds ?? EMPTY;
  let byCross = known.get(own);
  if (!byCross) known.set(own, (byCross = new Map()));
  let bonds = byCross.get(cross);
  if (!bonds) byCross.set(cross, (bonds = combined(isBondTable(own) ? tableBonds(own) : recordBonds(own), crossOf(cross))));
  return bonds;
}

const EMPTY: BondDocument[] = [];

export function isBondTable(bonds: SceneDocument["bonds"] | SceneDocument["crossBonds"]): bonds is BondTable {
  return bonds !== undefined && !Array.isArray(bonds);
}

export function isCrossBondTable(bonds: SceneDocument["crossBonds"] | undefined): bonds is CrossBondTable {
  return bonds !== undefined && !Array.isArray(bonds);
}

type CrossBonds = CellBonds & { image(bond: number): CellIndex };

function crossOf(cross: CrossBondDocument[] | CrossBondTable): CrossBonds {
  if (!isCrossBondTable(cross)) {
    const records = cross;
    return {
      ...recordBonds(records),
      image: (bond) => records[bond].image,
    };
  }
  return {
    ...tableBonds(cross),
    image: (bond) => [cross.image[3 * bond], cross.image[3 * bond + 1], cross.image[3 * bond + 2]] as unknown as CellIndex,
  };
}

type CellBonds = Omit<Bonds, "inCell" | "image">;

function recordBonds(records: readonly BondDocument[]): CellBonds {
  const pair = (bond: number) => records[bond] as unknown as [number, number];
  const legacy = (bond: number) => Array.isArray(records[bond]);
  return {
    length: records.length,
    start: (bond) => (legacy(bond) ? pair(bond)[0] : records[bond].start),
    end: (bond) => (legacy(bond) ? pair(bond)[1] : records[bond].end),
    strain: (bond) => (legacy(bond) ? 0 : records[bond].strain),
    order: (bond) => (legacy(bond) ? 1 : records[bond].order ?? 1),
    legacy,
  };
}

function tableBonds(table: BondTable): CellBonds {
  return {
    length: table.count,
    start: (bond) => table.ends[2 * bond],
    end: (bond) => table.ends[2 * bond + 1],
    strain: (bond) => table.strain[bond],
    order: (bond) => table.order[bond] || 1,
    legacy: () => false,
  };
}

function combined(cell: CellBonds, cross: CrossBonds): Bonds {
  const inCell = cell.length;
  return {
    length: inCell + cross.length,
    inCell,
    start: (bond) => (bond < inCell ? cell.start(bond) : cross.start(bond - inCell)),
    end: (bond) => (bond < inCell ? cell.end(bond) : cross.end(bond - inCell)),
    strain: (bond) => (bond < inCell ? cell.strain(bond) : cross.strain(bond - inCell)),
    order: (bond) => (bond < inCell ? cell.order(bond) : cross.order(bond - inCell)),
    image: (bond) => (bond < inCell ? UNMOVED : cross.image(bond - inCell)),
    legacy: (bond) => bond < inCell && cell.legacy(bond),
  };
}
