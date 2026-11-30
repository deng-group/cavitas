import { describe, expect, it } from "vitest";
import { densityBlocks } from "../src/viewer/gpu/density-blocks";
import type { Cell } from "../src/document/presentation-types";

const box = (count: number, repeat = 0.5): Cell[] => {
  const cells: Cell[] = [];
  for (let a = -count; a <= count; a += 1) for (let b = -count; b <= count; b += 1) for (let c = -count; c <= count; c += 1) {
    const central = a === 0 && b === 0 && c === 0;
    cells.push({ index: [a, b, c], offset: [a * 10 + 0, b * 10 + 0, c * 10 + 0], opacity: central ? 1 : repeat, central });
  }
  return cells;
};

describe("a density repeat as blocks", () => {
  it("is one block when the cells fill a box, the cell under study at its own share", () => {
    const [block, ...rest] = densityBlocks(box(1));
    expect(rest).toHaveLength(0);
    expect(block).toMatchObject({ offset: [-10, -10, -10], span: [3, 3, 3], centre: [1, 1, 1], centreShare: 1, others: 0.5, opacity: 1 });
  });

  it("is a block a cell when the cells do not fill a box, or their shares differ", () => {
    expect(densityBlocks(box(1).filter((cell) => cell.index.join() !== "1,1,1"))).toHaveLength(26);
    const uneven = box(1).map((cell, at) => (at === 3 ? { ...cell, opacity: 0.3 } : cell));
    expect(densityBlocks(uneven)).toHaveLength(27);
  });

  it("is the cell under study alone on a moving frame drawn smaller", () => {
    const blocks = densityBlocks(box(3), true);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ span: [1, 1, 1], offset: [0, 0, 0] });
  });

  it("is the one cell as it was, and draws nothing for cells drawn at nothing", () => {
    expect(densityBlocks(box(0))).toEqual([{ offset: [0, 0, 0], span: [1, 1, 1], centre: null, centreShare: 1, others: 1, opacity: 1 }]);
    expect(densityBlocks(box(1, 0)).map((block) => block.span)).toEqual([[1, 1, 1]]);
  });
});
