import { describe, expect, it } from "vitest";
import { ATOMIC_MASSES, composition, density, hillOrder, signed, stressTensor, summaryText } from "../src/lib/summary";
import type { LatticeDocument } from "../src/types";

const sites = (symbols: string) => symbols.split(" ");

const cubic = (edge: number): LatticeDocument => ({
  matrix: [[edge, 0, 0], [0, edge, 0], [0, 0, edge]],
  inverse: [[1 / edge, 0, 0], [0, 1 / edge, 0], [0, 0, 1 / edge]],
  lengths: [edge, edge, edge],
  angles: [90, 90, 90],
  volume: edge ** 3,
});

describe("the Summary tab's composition", () => {
  it("writes the formula in Hill order: carbon, hydrogen, then the rest alphabetically", () => {
    expect(hillOrder(["O", "Zr", "H", "C"])).toEqual(["C", "H", "O", "Zr"]);
    expect(hillOrder(["O", "H", "Si"])).toEqual(["H", "O", "Si"]);
    const made = composition(sites("Zr O O C H H C C"));
    expect(made.formula).toBe("C3H2O2Zr");
    expect(made.atoms).toBe(8);
    expect(made.elements.map((row) => row.symbol)).toEqual(["C", "H", "O", "Zr"]);
  });

  it("reduces the formula by the counts' common divisor and says how many units the cell holds", () => {
    const made = composition(sites("Si Si Si Si O O O O O O O O"));
    expect(made.formula).toBe("O8Si4");
    expect(made.reduced).toBe("O2Si");
    expect(made.units).toBe(4);
  });

  it("gives the share of the atoms and of the mass, each summing to a hundred", () => {
    const made = composition(sites("O H H"));
    const share = (key: "atomPercent" | "massPercent") => made.elements.reduce((sum, row) => sum + (row[key] ?? 0), 0);
    expect(share("atomPercent")).toBeCloseTo(100, 10);
    expect(share("massPercent")).toBeCloseTo(100, 10);
    const oxygen = made.elements.find((row) => row.symbol === "O")!;
    expect(oxygen.atomPercent).toBeCloseTo(100 / 3, 10);
    expect(oxygen.massPercent).toBeCloseTo((100 * ATOMIC_MASSES.O) / (ATOMIC_MASSES.O + 2 * ATOMIC_MASSES.H), 10);
    expect(made.mass).toBeCloseTo(18.015, 2);
  });

  it("counts a guest's atoms beside the element's, and the sites a frame does not hold not at all", () => {
    const made = composition(sites("Zn O O C O"), [3, 4]);
    expect(made.guests).toBe(2);
    expect(made.elements.find((row) => row.symbol === "O")!.guests).toBe(1);
    const rung = composition(sites("Zn O O C O"), [3, 4], Uint8Array.from([1, 1, 1, 0, 0]));
    expect(rung.atoms).toBe(3);
    expect(rung.guests).toBe(0);
    expect(rung.formula).toBe("O2Zn");
  });

  it("normalises a symbol's case, so FE and Fe are one element", () => {
    expect(composition(sites("FE Fe fe")).formula).toBe("Fe3");
  });

  it("gives no mass, and so no mass share and no density, for an element with no weight", () => {
    const made = composition(sites("C Xx"));
    expect(made.mass).toBeNull();
    expect(made.elements.every((row) => row.massPercent === null)).toBe(true);
    expect(density(made.mass, cubic(10))).toBeNull();
  });
});

describe("the Summary tab's cell and stress", () => {
  it("says the density in g/cm³ from the standard weights and the stored volume", () => {
    // Eight silicon atoms in diamond silicon's 5.431 Å cell: 2.329 g/cm³.
    const made = composition(sites("Si Si Si Si Si Si Si Si"));
    expect(density(made.mass, cubic(5.431))).toBeCloseTo(2.329, 3);
  });

  it("writes a Voigt stress as the symmetric tensor it stands for", () => {
    expect(stressTensor([1, 2, 3, 4, 5, 6])).toEqual([
      [1, 6, 5],
      [6, 2, 4],
      [5, 4, 3],
    ]);
  });

  it("sets a negative number with a true minus and drops the sign of a rounded zero", () => {
    expect(signed(-1.23456, 3)).toBe("−1.235");
    expect(signed(1.5, 1)).toBe("1.5");
    expect(signed(-0.0001, 3)).toBe("0.000");
  });

  it("copies as plain ASCII text an agent can read, with the values the frame carried", () => {
    const text = summaryText({
      composition: composition(sites("O H H")),
      lattice: cubic(10),
      energy: -14.2,
      relative: 0.5,
      fmax: 0.02,
      pressure: -0.1,
      stress: [0.1, 0.2, 0.3, 0, 0, 0],
    });
    expect(text).toContain("formula  H2O");
    expect(text).toContain("atoms    3");
    expect(text).toMatch(/^O\s+1\s+33\.33\s+88\.81$/m);
    expect(text).toContain("volume   1000.000 A^3");
    expect(text).toContain("energy   -14.200000 eV, -4.733333 eV/atom");
    expect(text).toContain("+0.500000 eV relative to frame 0");
    expect(text).toContain("stress   xx 0.1000");
    expect(text).not.toMatch(/[^\x00-\x7f]/);
  });

  it("leaves out what the frame did not carry", () => {
    const text = summaryText({ composition: composition(sites("Si")), lattice: cubic(5) });
    expect(text).not.toContain("energy");
    expect(text).not.toContain("stress");
  });
});
