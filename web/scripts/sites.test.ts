import { describe, expect, it } from "vitest";
import { sitesAt, sitesOf } from "../src/document/sites";
import type { SiteDocument, SiteTable, Vec3 } from "../src/types";

const records: SiteDocument[] = [
  { symbol: "Al", cartesian: [0.1, 0.2, 0.30000000000000004], fractional: [0.01, 0.02, 0.03] },
  { symbol: "O", cartesian: [-1.5, 2, 3e-12], fractional: [0.5, -0.25, 1] },
  { symbol: "Al", cartesian: [4, 5, 6], fractional: [0.4, 0.5, 0.6] },
];
const table: SiteTable = {
  count: 3,
  symbols: ["Al", "O"],
  symbolOf: Uint8Array.from([0, 1, 0]),
  cartesian: Float64Array.from(records.flatMap((site) => site.cartesian)),
  fractional: Float64Array.from(records.flatMap((site) => site.fractional)),
};

describe("a scene's sites, read one way whatever form they came in", () => {
  it("reads the same symbols and points from records and from a table", () => {
    const [fromRecords, fromTable] = [sitesOf({ sites: records }), sitesOf({ sites: table })];
    expect(fromTable.length).toBe(fromRecords.length);
    expect(fromTable.symbols()).toEqual(fromRecords.symbols());
    expect(fromTable.cartesians()).toEqual(fromRecords.cartesians());
    for (let site = 0; site < 3; site += 1) {
      expect(fromTable.symbol(site)).toBe(fromRecords.symbol(site));
      expect(fromTable.fractional(site)).toEqual(fromRecords.fractional(site));
    }
  });

  it("reads the same points by index and as a column, and a table keeps no list of them", () => {
    const [fromRecords, fromTable] = [sitesOf({ sites: records }), sitesOf({ sites: table })];
    for (const sites of [fromRecords, fromTable]) {
      const points = sites.points();
      expect(points.length).toBe(3);
      expect(Array.from({ length: 4 }, (_, site) => points.at(site))).toEqual([...records.map((site) => site.cartesian), undefined]);
      expect(Array.from(sites.coordinates())).toEqual(records.flatMap((site) => site.cartesian));
    }
    expect(fromTable.points().column).toBe(table.cartesian);
    expect(fromTable.coordinates()).toBe(table.cartesian);
  });

  it("hands back a record's own point, never a copy", () => {
    expect(sitesOf({ sites: records }).cartesian(1)).toBe(records[1].cartesian);
  });

  it("stands the sites somewhere else without touching the document", () => {
    const moved: Vec3[] = [[9, 9, 9], [8, 8, 8], [7, 7, 7]];
    for (const sites of [records, table]) {
      const placed = sitesOf({ sites: sitesAt({ sites }, moved) });
      expect(placed.cartesians()).toEqual(moved);
      expect(placed.symbols()).toEqual(["Al", "O", "Al"]);
      expect(sitesOf({ sites }).cartesian(0)).toEqual([0.1, 0.2, 0.30000000000000004]);
    }
  });
});
