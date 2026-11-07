import { describe, expect, it } from "vitest";
import { drawnCells } from "../src/lib/cells";
import { DEFAULT_SETTINGS } from "../src/state/defaults";
import { SettingsSchema } from "../src/settings/schema";
import type { SceneDocument } from "../src/types";
import { hullMeshes } from "../src/viewer/shapes";

const lattice = { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 };
const tetrahedron = (site: number, symbol: string, at: number) => ({
  site,
  symbol,
  vertices: [[at, 0, 0], [at + 1, 0, 0], [at, 1, 0], [at, 0, 1]],
  faces: [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]],
});
const document = {
  version: 10,
  title: "",
  lattice,
  sites: [
    { symbol: "Al", cartesian: [0, 0, 0], fractional: [0, 0, 0] },
    { symbol: "Si", cartesian: [5, 0, 0], fractional: [0.5, 0, 0] },
  ],
  bonds: [],
  crossBonds: [],
  guestIndices: [],
  polyhedra: [tetrahedron(0, "Al", 0), tetrahedron(1, "Si", 5)],
} as unknown as SceneDocument;
const one = { count: 1, mode: "both" };
const cells = drawnCells(lattice as never, { a: one, b: one, c: one } as never, 0.5);
const elementColor = (symbol: string) => (symbol === "Al" ? "#bfa6a6" : "#f0c8a0");

describe("polyhedraColor", () => {
  it("is unset by default, so each polyhedron keeps its centre's element colour", () => {
    expect(DEFAULT_SETTINGS.polyhedraColor).toBeNull();
    const meshes = hullMeshes(document, { ...DEFAULT_SETTINGS, showPolyhedra: true }, cells, elementColor);
    expect(meshes.map((mesh) => mesh.color).sort()).toEqual(["#bfa6a6", "#f0c8a0"]);
  });

  it("draws every polyhedron in the one colour set", () => {
    const settings = { ...DEFAULT_SETTINGS, showPolyhedra: true, polyhedraColor: "#4f9dde" };
    const meshes = hullMeshes(document, settings, cells, elementColor);
    expect(meshes.map((mesh) => mesh.color)).toEqual(["#4f9dde"]);
    expect(meshes[0].positions.length).toBe(9 * 8);
  });

  it("refuses a colour that is not #rrggbb", () => {
    expect(SettingsSchema.safeParse({ polyhedraColor: "#4f9dde" }).success).toBe(true);
    expect(SettingsSchema.safeParse({ polyhedraColor: "blue" }).success).toBe(false);
  });
});

describe("a part's polyhedra", () => {
  const withParts = (parts: unknown) => ({ ...document, parts } as unknown as SceneDocument);
  const shown = { ...DEFAULT_SETTINGS, showPolyhedra: true };
  const solidsByColor = (meshes: ReturnType<typeof hullMeshes>) =>
    Object.fromEntries(meshes.map((mesh) => [mesh.color, mesh.positions.length / (9 * 4)]));

  it("takes the part's polyhedraColor for every solid centred on its atoms", () => {
    const meshes = hullMeshes(withParts([{ name: "one Al", sites: [0], style: { polyhedraColor: "#d62728" } }]), shown, cells, elementColor);
    expect(solidsByColor(meshes)).toEqual({ "#d62728": 1, "#f0c8a0": 1 });
  });

  it("puts the part's colour over the scene's one colour, and the scene's over the element's", () => {
    const settings = { ...shown, polyhedraColor: "#4f9dde" };
    const meshes = hullMeshes(withParts([{ name: "one Al", sites: [0], style: { polyhedraColor: "#d62728" } }]), settings, cells, elementColor);
    expect(solidsByColor(meshes)).toEqual({ "#d62728": 1, "#4f9dde": 1 });
  });

  it("leaves out the solids of a part that says polyhedra: false, in every copy", () => {
    const meshes = hullMeshes(withParts([{ name: "hidden", sites: [1], style: { polyhedra: false } }]), shown, cells, elementColor);
    expect(solidsByColor(meshes)).toEqual({ "#bfa6a6": 1 });
  });

  it("colours and leaves out every periodic copy alike", () => {
    const two = { count: 2, mode: "both" };
    const copies = drawnCells(lattice as never, { a: two, b: one, c: one } as never, 1);
    expect(copies.length).toBeGreaterThan(1);
    const meshes = hullMeshes(
      withParts([
        { name: "one Al", sites: [0], style: { polyhedraColor: "#d62728" } },
        { name: "hidden", sites: [1], style: { polyhedra: false } },
      ]),
      shown, copies, elementColor,
    );
    expect(solidsByColor(meshes)).toEqual({ "#d62728": copies.length });
  });

  it("gives different parts their own colours in one scene", () => {
    const meshes = hullMeshes(
      withParts([
        { name: "near", sites: [0], style: { polyhedraColor: "#d62728" } },
        { name: "far", sites: [1], style: { polyhedraColor: "#2ca02c" } },
      ]),
      shown, cells, elementColor,
    );
    expect(solidsByColor(meshes)).toEqual({ "#d62728": 1, "#2ca02c": 1 });
  });
});
