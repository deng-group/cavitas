/** The chains and residues a scene's file names (`spec/figure/bio.md`), read out of the document's packed columns the first time they are asked for. */
import type { SceneDocument } from "../types";
import { blockValues, type Block } from "./codec";

/** As the readers write them (`cavitas/residues.py`, `rust/cavitas-scene/src/residues.rs`). */
export interface ResiduesDocument {
  columns: 1;
  count: number;
  sites: number;
  chains: string[];
  chainOf: Block;
  names: string[];
  nameOf: Block;
  number: Block;
  hetero: Block;
  atoms: string[];
  atomOf: Block;
  residueOf: Block;
  insertions?: [number, string][];
  alternates?: [number, string][];
  b?: Block;
  helices?: [number, number][];
  strands?: [number, number][];
}

/**
 * The residues of a protein or a nucleic acid, a row each, and what each site is called in its own. Chains, numbers and
 * names are the author's. An index column names a place in the list beside it.
 */
export interface Residues {
  readonly count: number;
  readonly chains: readonly string[];
  readonly chainOf: ArrayLike<number>;
  readonly names: readonly string[];
  readonly nameOf: ArrayLike<number>;
  readonly number: ArrayLike<number>;
  /** The insertion code of the residues that have one. */
  readonly insertions: ReadonlyMap<number, string>;
  /** 1 for a residue of `HETATM` rows. */
  readonly hetero: ArrayLike<number>;
  readonly atoms: readonly string[];
  /** Each site's name in its residue, and its residue. */
  readonly atomOf: ArrayLike<number>;
  readonly residueOf: ArrayLike<number>;
  /** The alternate location of the sites that have one. */
  readonly alternates: ReadonlyMap<number, string>;
  /** Each site's B factor in Å², or null where the file gives none. */
  readonly b: ArrayLike<number> | null;
  /** The first and last residue of every helix and strand the file records. */
  readonly helices: readonly (readonly [number, number])[];
  readonly strands: readonly (readonly [number, number])[];
}

const read = new WeakMap<ResiduesDocument, Residues>();

export function residuesOf(document: Pick<SceneDocument, "residues">): Residues | null {
  const packed = document.residues;
  if (!packed) return null;
  let residues = read.get(packed);
  if (!residues) {
    const { count, sites } = packed;
    const column = (block: Block, rows: number, names = Infinity): ArrayLike<number> => {
      const values = blockValues(block);
      if (values.length !== rows) throw new Error(`the scene's residues hold ${values.length} values where they have ${rows} rows`);
      for (let row = 0; names < Infinity && row < rows; row += 1) if (values[row] >= names) throw new Error("the scene's residues name an entry they do not list");
      return values;
    };
    residues = {
      count,
      chains: packed.chains, chainOf: column(packed.chainOf, count, packed.chains.length),
      names: packed.names, nameOf: column(packed.nameOf, count, packed.names.length),
      number: column(packed.number, count), insertions: new Map(packed.insertions), hetero: column(packed.hetero, count),
      atoms: packed.atoms, atomOf: column(packed.atomOf, sites, packed.atoms.length), residueOf: column(packed.residueOf, sites, count),
      alternates: new Map(packed.alternates), b: packed.b ? column(packed.b, sites) : null,
      helices: packed.helices ?? [], strands: packed.strands ?? [],
    };
    read.set(packed, residues);
  }
  return residues;
}
