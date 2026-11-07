import type { CellIndex, SceneDocument, Vec3 } from "../types";
import { formatMeasurement, measure } from "./measure";
import { neighbours } from "./query";
import { sitesOf } from "../document/sites";

/**
 * The picked atoms as text to paste to someone who cannot see the screen: an
 * agent, a colleague, a notebook cell.
 *
 * Each atom is named the one way that survives leaving the viewer, by its
 * site index in the file it was read from (`spec/figure/parts-and-borders.md`
 * says why a label will not do), with its element, whether it is guest or
 * framework, where it is, and what it is bonded to. Then what the atoms
 * measure, and the indices as a Python list that `parts=` takes as it is.
 */

export interface DescribedAtom {
  site: number;
  image: CellIndex;
  /** Where the copy picked is drawn, in Å. */
  at: Vec3;
}

export interface Description {
  document: SceneDocument;
  atoms: readonly DescribedAtom[];
  title?: string;
  /** The frame on screen, for a run of them: 0-based index and how many. */
  frame?: { index: number; count: number };
}

/** The most atoms named one by one; the Python list always holds them all. */
export const DESCRIBED = 200;

/** The most neighbours named after an atom. */
const NEIGHBOURS = 8;

const fixed = (values: readonly number[], digits: number) => values.map((value) => value.toFixed(digits)).join(" ");

export function describeAtoms({ document, atoms, title, frame }: Description): string {
  const { lattice } = document;
  const sites = sitesOf(document);
  const symbolOf = (site: number): string => (site >= 0 && site < sites.length ? sites.symbol(site) : "?");
  const guests = new Set(document.guestIndices);
  const bonded = neighbours(document);
  const periodic = lattice.volume > 1e-9;
  const where = [title ? `in "${title}"` : "", frame && frame.count > 1 ? `on frame ${frame.index} of ${frame.count} (0-based)` : ""]
    .filter(Boolean)
    .join(", ");
  const lines = [
    `${atoms.length === 1 ? "1 atom" : `${atoms.length} atoms`} selected${where ? ` ${where}` : ""}, in the order picked.`,
    "#n is the site index: 0-based, in the order of the structure file. Positions in Å.",
    "",
  ];

  for (const atom of atoms.slice(0, DESCRIBED)) {
    const symbol = symbolOf(atom.site);
    const kind = guests.has(atom.site) ? "guest" : "framework";
    const cell = atom.image.some((value) => value !== 0) ? `, cell ${atom.image.join(" ")}` : "";
    const fractional = periodic
      ? `, fractional ${fixed([0, 1, 2].map((column) =>
          atom.at[0] * lattice.inverse[0][column] + atom.at[1] * lattice.inverse[1][column] + atom.at[2] * lattice.inverse[2][column]), 4)}`
      : "";
    const near = bonded[atom.site] ?? [];
    const bonds = near.length
      ? `; bonded to ${near.slice(0, NEIGHBOURS).map((other) => `#${other} ${symbolOf(other)}`).join(", ")}${near.length > NEIGHBOURS ? ` and ${near.length - NEIGHBOURS} more` : ""}`
      : "; no bonds";
    lines.push(`#${atom.site} ${symbol} (${kind}${cell}) at ${fixed(atom.at, 3)}${fractional}${bonds}`);
  }
  if (atoms.length > DESCRIBED) lines.push(`... and ${atoms.length - DESCRIBED} more, in the list below.`);

  const measured = measure(atoms.map((atom) => atom.at), lattice);
  if (measured) {
    const chain = atoms.map((atom) => `#${atom.site}`).join("–");
    const name = { distance: "Distance", angle: "Angle", dihedral: "Dihedral" }[measured.kind];
    const nearest = measured.nearest ? `; ${measured.nearest.distance.toFixed(3)} Å through the nearest image` : "";
    lines.push("", `${name} ${chain}: ${formatMeasurement(measured)}${measured.kind === "distance" && nearest ? " as drawn" : ""}${nearest}`);
  }

  const unique = [...new Set(atoms.map((atom) => atom.site))];
  lines.push("", `sites = [${unique.join(", ")}]`);
  return lines.join("\n");
}
