/** The colour of each residue (`spec/figure/bio.md`, Colour). Categories take Tol's qualitative schemes, https://sronpersonalpages.nl/~pault/. */
import type { Residues } from "../../feature/public";
import type { Chains } from "./chains";
import { COIL, HELIX, STRAND, type Elements } from "./secondary";

export const SCHEMES = { chain: "Chain", structure: "Structure", residue: "Residue", position: "Position", "b-factor": "B factor" } as const;
export type Scheme = keyof typeof SCHEMES;

/** A value a residue, and how a layer's shapes draw it; no label for a key that would say nothing. */
export interface Coloring {
  values: Float32Array;
  palette?: { value: number; color: string; label: string }[];
  map?: string[];
  range?: [number, number];
  label?: string;
  unit?: string;
}

const CHAINS = ["#77AADD", "#EE8866", "#44AA99", "#CC6677", "#DDCC77", "#AA4499", "#88CCEE", "#999933", "#332288", "#BBCC33", "#882255", "#117733"];
const NUCLEIC = 3;
const STRUCTURE = [
  { value: HELIX, color: "#CC6677", label: "Helix" }, { value: STRAND, color: "#DDCC77", label: "Strand" },
  { value: COIL, color: "#BBBBBB", label: "Coil" }, { value: NUCLEIC, color: "#77AADD", label: "Nucleic acid" },
];
/** Side chains by their charge and polarity at pH 7, and bases, in the order of their colours. */
const KINDS = [
  { label: "Nonpolar", color: "#DDCC77", names: "ALA GLY ILE LEU MET MSE PHE PRO TRP VAL" }, { label: "Polar", color: "#44AA99", names: "ASN CYS GLN HIS SER THR TYR" },
  { label: "Acidic", color: "#CC6677", names: "ASP GLU" }, { label: "Basic", color: "#77AADD", names: "ARG LYS" },
  { label: "A", color: "#EE8866", names: "A DA" }, { label: "C", color: "#332288", names: "C DC" }, { label: "G", color: "#AA4499", names: "G DG" }, { label: "T, U", color: "#BBCC33", names: "DT T U" },
  { label: "Other", color: "#BBBBBB", names: "" },
];
const SPECTRUM = ["#3B5BA5", "#5FA8C6", "#A9CF8E", "#EDC15C", "#C8453B"];

export function coloringOf(scheme: Scheme, residues: Residues, chains: Chains, { kind }: Elements): Coloring {
  const { count, chainOf, names, nameOf, b, residueOf } = residues, values = new Float32Array(count);
  /** The entries some residue of a chain has, so the key names nothing that is not there. */
  const present = <Entry extends { value: number }>(listed: Entry[]): Entry[] => {
    const held = new Set(Array.from(chains.residues, (residue) => values[residue]));
    return listed.filter(({ value }) => held.has(value));
  };
  switch (scheme) {
    case "chain": {
      for (let residue = 0; residue < count; residue += 1) values[residue] = chainOf[residue];
      const listed = present(residues.chains.map((name, value) => ({ value, color: "", label: name || "–" }))).map((entry, at) => ({ ...entry, color: CHAINS[at % CHAINS.length] }));
      if (listed.length <= CHAINS.length) return { values, palette: listed, ...(listed.length > 1 ? { label: "Chain" } : {}) };
      const place = new Map(listed.map(({ value }, at) => [value, at % CHAINS.length]));
      return { values: values.map((value) => place.get(value) ?? 0), palette: CHAINS.map((color, value) => ({ value, color, label: String(value + 1) })) };
    }
    case "structure":
      values.fill(COIL);
      chains.residues.forEach((residue, point) => { values[residue] = chains.nucleic[point] ? NUCLEIC : kind[point]; });
      return { values, palette: present(STRUCTURE), label: "Structure" };
    case "residue": {
      const of = names.map((name) => { const at = KINDS.findIndex((entry) => entry.names.split(" ").includes(name)); return at < 0 ? KINDS.length - 1 : at; });
      for (let residue = 0; residue < count; residue += 1) values[residue] = of[nameOf[residue]];
      return { values, palette: present(KINDS.map(({ color, label }, value) => ({ value, color, label }))), label: "Residue" };
    }
    case "position": {
      const seen = new Map<number, number[]>();
      for (const residue of chains.residues) seen.set(chainOf[residue], [...seen.get(chainOf[residue]) ?? [], residue]);
      for (const own of seen.values()) own.forEach((residue, at) => { values[residue] = own.length > 1 ? at / (own.length - 1) : 0; });
      return { values, map: SPECTRUM, range: [0, 1], label: "Along the chain" };
    }
    case "b-factor": {
      const atoms = new Uint32Array(count);
      for (let site = 0; site < residueOf.length; site += 1) { values[residueOf[site]] += b![site]; atoms[residueOf[site]] += 1; }
      for (let residue = 0; residue < count; residue += 1) values[residue] /= atoms[residue];
      const ordered = Float32Array.from(chains.residues, (residue) => values[residue]).sort(), at = (share: number) => ordered[Math.round(share * (ordered.length - 1))] ?? 0;
      return { values, map: SPECTRUM, range: [at(0.05), at(0.95)], label: "B factor", unit: "Å²" };
    }
  }
}
