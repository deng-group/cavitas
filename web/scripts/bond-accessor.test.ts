import { describe, expect, it } from "vitest";
import { bondsOf } from "../src/document/bonds";
import type { BondDocument, BondTable, CrossBondDocument } from "../src/types";

const records: BondDocument[] = [
  { start: 0, end: 1, length: 1.5, strain: 0.25, order: 2 },
  { start: 1, end: 2, length: 1.1, strain: -0.5 },
];
const table: BondTable = {
  count: 2,
  ends: Uint32Array.from([0, 1, 1, 2]),
  length: Float64Array.from([1.5, 1.1]),
  strain: Float64Array.from([0.25, -0.5]),
  order: Uint8Array.from([2, 0]),
};
const cross: CrossBondDocument[] = [{ start: 2, end: 0, length: 2, strain: 0, image: [1, 0, -1], order: 3 }];

describe("a scene's bonds, numbered one way whatever form they came in", () => {
  it("reads records and a table the same, the cell's bonds before the cross bonds", () => {
    const [fromRecords, fromTable] = [bondsOf({ bonds: records, crossBonds: cross }), bondsOf({ bonds: table, crossBonds: cross })];
    expect([fromTable.length, fromTable.inCell]).toEqual([3, 2]);
    for (let bond = 0; bond < 3; bond += 1)
      for (const read of ["start", "end", "strain", "order", "image", "legacy"] as const)
        expect(fromTable[read](bond)).toEqual(fromRecords[read](bond));
    expect(fromTable.order(1)).toBe(1);
    expect(fromTable.image(0)).toEqual([0, 0, 0]);
    expect(fromTable.image(2)).toEqual([1, 0, -1]);
  });

  it("reads a bare pair from an old scene as an unstrained single bond", () => {
    const old = [[3, 4]] as unknown as BondDocument[];
    const bonds = bondsOf({ bonds: old, crossBonds: [] });
    expect([bonds.start(0), bonds.end(0), bonds.strain(0), bonds.order(0), bonds.legacy(0)]).toEqual([3, 4, 0, 1, true]);
  });
});
