import masses from "../../../cavitas/data/atomic-masses.json";
import type { LatticeDocument } from "../types";

/**
 * The few numbers a structure is first described by: what it is made of, the
 * cell it is in, and what a calculation said about it.
 *
 * Nothing here is computed that the frame did not already hold. A count is a
 * count of sites, a mass is a sum of standard atomic weights, a density is
 * that mass over the stored cell's volume, and the energy and the stress are
 * read from the scene's properties exactly as the Properties tab reads them.
 *
 * The masses are imported from `cavitas/data/atomic-masses.json`, written from
 * `ase.data.atomic_masses` and held to it by `tests/test_atomic_masses.py`, so
 * a density said here is the one `atoms.get_masses().sum() / atoms.get_volume()`
 * would say in the notebook.
 */

/** Standard atomic weight in g/mol, by element symbol. */
export const ATOMIC_MASSES: Readonly<Record<string, number>> = masses.masses;

/** g/mol per Å³ to g/cm³: 1 u is 1.66053906660e-24 g, 1 Å³ is 1e-24 cm³. */
const DENSITY = 1.6605390666;

export interface ElementRow {
  symbol: string;
  count: number;
  /** Of the atoms, 0–100. */
  atomPercent: number;
  /** Of the mass, 0–100; null when an element has no tabulated weight. */
  massPercent: number | null;
  /** Of these atoms, how many are a guest's. */
  guests: number;
}

export interface Composition {
  atoms: number;
  guests: number;
  /** Hill order: C, then H, then the rest alphabetically; alphabetical with no carbon. */
  elements: ElementRow[];
  /** The cell's formula in Hill order, e.g. `C48H28O32Zr6`. */
  formula: string;
  /** The formula divided by the counts' greatest common divisor. */
  reduced: string;
  /** How many reduced formula units the cell holds. */
  units: number;
  /** The cell's mass in g/mol; null when any element has no tabulated weight. */
  mass: number | null;
}

/** An element symbol as the periodic table writes it, however it arrived. */
function normal(symbol: string): string {
  return symbol.charAt(0).toUpperCase() + symbol.slice(1).toLowerCase();
}

/** Hill order, the order a formula in a database or a paper is written in. */
export function hillOrder(symbols: readonly string[]): string[] {
  const carbon = symbols.includes("C");
  return [...symbols].sort((first, second) => {
    if (carbon) {
      const rank = (symbol: string) => (symbol === "C" ? 0 : symbol === "H" ? 1 : 2);
      const difference = rank(first) - rank(second);
      if (difference) return difference;
    }
    return first < second ? -1 : first > second ? 1 : 0;
  });
}

function gcd(first: number, second: number): number {
  while (second) [first, second] = [second, first % second];
  return first;
}

function formulaOf(counts: readonly [string, number][]): string {
  return counts.map(([symbol, count]) => (count === 1 ? symbol : `${symbol}${count}`)).join("");
}

/**
 * What the atoms are, counted.
 *
 * `present` is a frame's presence mask when the sequence is a loading series
 * whose rungs hold different guests (`FramesDocument.present`); a site it
 * marks 0 is not in that frame and is not counted.
 */
export function composition(
  symbols: readonly string[],
  guestIndices: readonly number[] = [],
  present: Uint8Array | null = null,
): Composition {
  const counts = new Map<string, number>();
  const guestCounts = new Map<string, number>();
  const guests = new Set(guestIndices);
  let atoms = 0;
  let guestAtoms = 0;
  symbols.forEach((written, index) => {
    if (present && !present[index]) return;
    const symbol = normal(written);
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
    atoms += 1;
    if (guests.has(index)) {
      guestCounts.set(symbol, (guestCounts.get(symbol) ?? 0) + 1);
      guestAtoms += 1;
    }
  });

  const order = hillOrder([...counts.keys()]);
  const weighed = order.every((symbol) => ATOMIC_MASSES[symbol] !== undefined);
  const mass = weighed ? order.reduce((sum, symbol) => sum + counts.get(symbol)! * ATOMIC_MASSES[symbol], 0) : null;
  const elements = order.map((symbol) => {
    const count = counts.get(symbol)!;
    return {
      symbol,
      count,
      atomPercent: atoms ? (100 * count) / atoms : 0,
      massPercent: mass ? (100 * count * ATOMIC_MASSES[symbol]) / mass : null,
      guests: guestCounts.get(symbol) ?? 0,
    };
  });
  const pairs = elements.map(({ symbol, count }) => [symbol, count] as [string, number]);
  const units = pairs.reduce((divisor, [, count]) => gcd(divisor, count), 0) || 1;
  return {
    atoms,
    guests: guestAtoms,
    elements,
    formula: formulaOf(pairs),
    reduced: formulaOf(pairs.map(([symbol, count]) => [symbol, count / units])),
    units,
    mass,
  };
}

/** The cell's density in g/cm³, or null with no mass or no volume to divide it by. */
export function density(mass: number | null, lattice: LatticeDocument): number | null {
  if (mass === null || !(lattice.volume > 0)) return null;
  return (mass * DENSITY) / lattice.volume;
}

/**
 * A Voigt stress `xx yy zz yz xz xy` as the symmetric tensor it stands for,
 * row by row: `[[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]]`.
 */
export function stressTensor(voigt: readonly number[]): [number, number, number][] {
  const [xx, yy, zz, yz, xz, xy] = voigt;
  return [
    [xx, xy, xz],
    [xy, yy, yz],
    [xz, yz, zz],
  ];
}

/** A signed number with a true minus, for a column that is read rather than parsed. */
export function signed(value: number, digits: number): string {
  const text = value.toFixed(digits);
  // `-0.000` is a rounding artefact, not a direction.
  if (/^-0\.?0*$/.test(text)) return text.slice(1);
  return text.startsWith("-") ? `−${text.slice(1)}` : text;
}

export interface SummaryText {
  composition: Composition;
  lattice: LatticeDocument;
  energy?: number | null;
  /** Energy measured from the first frame's, for a sequence. */
  relative?: number | null;
  fmax?: number | null;
  frms?: number | null;
  pressure?: number | null;
  stress?: readonly number[] | null;
}

/**
 * The tab as plain text, one fact a line, for the clipboard.
 *
 * Plain ASCII minus signs and fixed columns, so it pastes into a terminal, a
 * notebook cell or a message to an agent and still lines up.
 */
export function summaryText(summary: SummaryText): string {
  const { composition: made, lattice } = summary;
  const lines = [`formula  ${made.formula}${made.units > 1 ? ` (${made.reduced} x ${made.units})` : ""}`];
  lines.push(`atoms    ${made.atoms}${made.guests ? `, ${made.guests} of them guest` : ""}`);
  lines.push("");
  lines.push("element  count    at.%    wt.%");
  for (const row of made.elements) {
    const weight = row.massPercent === null ? "      -" : row.massPercent.toFixed(2).padStart(7);
    lines.push(`${row.symbol.padEnd(7)}${String(row.count).padStart(7)} ${row.atomPercent.toFixed(2).padStart(7)} ${weight}`);
  }
  lines.push("");
  const [a, b, c] = lattice.lengths;
  const [alpha, beta, gamma] = lattice.angles;
  lines.push(`cell     a ${a.toFixed(4)}  b ${b.toFixed(4)}  c ${c.toFixed(4)} A`);
  lines.push(`         alpha ${alpha.toFixed(3)}  beta ${beta.toFixed(3)}  gamma ${gamma.toFixed(3)} deg`);
  lines.push(`volume   ${lattice.volume.toFixed(3)} A^3`);
  if (made.mass !== null) lines.push(`mass     ${made.mass.toFixed(3)} g/mol`);
  const rho = density(made.mass, lattice);
  if (rho !== null) lines.push(`density  ${rho.toFixed(4)} g/cm^3`);
  const present = (value: number | null | undefined): value is number => value !== null && value !== undefined && Number.isFinite(value);
  if (present(summary.energy)) {
    lines.push("");
    lines.push(`energy   ${summary.energy.toFixed(6)} eV, ${(summary.energy / Math.max(1, made.atoms)).toFixed(6)} eV/atom`);
    if (present(summary.relative)) lines.push(`         ${summary.relative >= 0 ? "+" : ""}${summary.relative.toFixed(6)} eV relative to frame 0`);
  }
  if (present(summary.fmax)) lines.push(`fmax     ${summary.fmax.toFixed(4)} eV/A`);
  if (present(summary.frms)) lines.push(`frms     ${summary.frms.toFixed(4)} eV/A`);
  if (present(summary.pressure)) lines.push(`pressure ${summary.pressure.toFixed(4)} GPa`);
  if (summary.stress && summary.stress.length === 6) {
    const names = ["xx", "yy", "zz", "yz", "xz", "xy"];
    lines.push(`stress   ${summary.stress.map((value, index) => `${names[index]} ${value.toFixed(4)}`).join("  ")} GPa (Voigt, ASE sign)`);
  }
  return lines.join("\n");
}
