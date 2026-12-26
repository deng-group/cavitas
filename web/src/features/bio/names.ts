/** What a residue is called, and which one is under the pointer (`spec/figure/bio.md`, Naming a residue). */
import type { Hit, Residues } from "../../feature/public";
import type { Chains } from "./chains";
import type { Bases } from "./ribbon";

const AMINO = /^[A-Z]{3}$/;

/** `Leu 45 · A`: an amino acid's name in its usual letters, any other as the file writes it, its number with the insertion code, and its chain. */
export function residueName({ names, nameOf, number, insertions, chains, chainOf, hetero }: Residues, residue: number): string {
  const name = names[nameOf[residue]], chain = chains[chainOf[residue]];
  const called = AMINO.test(name) && !hetero[residue] ? name[0] + name.slice(1).toLowerCase() : name;
  return `${called} ${number[residue]}${insertions.get(residue) ?? ""}${chain ? ` · ${chain}` : ""}`;
}

/** A site of the residue a hit is of, or -1 for none: the atom itself, or the one a stretch, a base or its stem stands on there. */
export function siteUnder(hit: Hit | null, { traces }: Chains, bases: Bases): number {
  if (!hit) return -1;
  if (hit.kind === "atom") return hit.site;
  if (hit.layer !== "ribbon") return -1;
  return (hit.shape === "ribbon" ? traces[hit.number] : hit.shape === "mesh" ? bases?.corners.sites[bases.triangles[hit.number * 3]] : bases?.ends.sites[hit.number * 2]) ?? -1;
}
