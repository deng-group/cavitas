import { describe, expect, it } from "vitest";
import { cullingWorth } from "../src/viewer/gpu/cull-worth";

const SCREEN = 2880 * 1800;
/** Pixels an ångström at which a cube of `edge` ångström fills the picture's height, with the margin a scene opens with. */
const fitted = (edge: number) => 1800 / (edge * Math.sqrt(3) * 1.1);

/** A porous framework's repeat: 276 atoms and about as many sticks in 17 Å cells. */
function framework(repeat: number, zoom: number): number {
  const cells = repeat ** 3;
  return cullingWorth(620 * cells, 230 * cells, 276 * cells, zoom * fitted(17 * repeat), SCREEN);
}

/** A close-packed metal's repeat, four atoms in 3.61 Å cells, each drawn at `radius`. */
function metal(repeat: number, zoom: number, radius: number): number {
  const sites = 4 * repeat ** 3;
  return cullingWorth(sites, 4 * radius * radius * sites, sites, zoom * fitted(3.61 * repeat), SCREEN);
}

describe("what leaving buried rows out is worth", () => {
  it("is nothing for a framework a few cells across, near or far: nearly all of it shows", () => {
    for (const repeat of [1, 2, 3, 4, 6]) for (const zoom of [1, 4]) expect(framework(repeat, zoom)).toBeLessThan(0.8);
  });
  it("is less than it costs for a framework of half a million atoms, and more for one of a million", () => {
    expect(framework(12, 1)).toBeLessThan(1);
    expect(framework(16, 1)).toBeGreaterThan(1.25);
  });
  it("is much for a metal whose atoms fill it, and more the nearer it is", () => {
    expect(metal(16, 1, 1.35)).toBeGreaterThan(1.25);
    expect(metal(16, 4, 1.35)).toBeGreaterThan(metal(16, 1, 1.35));
    expect(metal(8, 4, 1.35)).toBeGreaterThan(1.25);
  });
  it("is nothing for a molecule or a layer, however many pixels they cover", () => {
    expect(cullingWorth(60, 90, 30, 200, SCREEN)).toBeLessThan(0.8);
  });
  it("grows with the rows, all else alike", () => {
    expect(cullingWorth(2e6, 4e5, 5e5, 5, SCREEN)).toBeGreaterThan(cullingWorth(1e6, 4e5, 5e5, 5, SCREEN));
  });
});
