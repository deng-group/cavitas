import type { Cell } from "../../document/presentation-types";

/**
 * The repeated cells of a density layer as blocks, each drawn by one march per level (`spec/rendering/volume-data.md`).
 *
 * The march samples the field periodically, so a ray may cross any number of cells; what a block adds is the share
 * each cell is drawn at. When the drawn cells fill a box, the cell under study is drawn at its own share and every
 * other at one share of their own, the whole box is one block. Otherwise each cell is a block of its own, as before.
 * A moving frame drawn smaller (`nearOnly`) marches the cell under study alone.
 */
export interface DensityBlock {
  /** The block's first cell's offset, in angstroms. */
  offset: readonly [number, number, number];
  /** Cells along each axis. */
  span: [number, number, number];
  /** The cell under study's index counted from the block's first cell, or null when it is not in the block. */
  centre: [number, number, number] | null;
  centreShare: number;
  others: number;
  /** The opacity the whole block is drawn at, over the shares. */
  opacity: number;
}

const single = (cell: Cell): DensityBlock => ({ offset: cell.offset, span: [1, 1, 1], centre: null, centreShare: 1, others: 1, opacity: cell.opacity });

export function densityBlocks(cells: readonly Cell[], nearOnly = false): DensityBlock[] {
  const centre = cells.find((cell) => cell.central)?.index;
  // While a frame is drawn smaller as it moves, the cell under study's density alone is marched; the far volume's overlay
  // (`gpu/far-volume.ts`) gives every other cell's, as it gives the far copies'.
  const near = (cell: Cell): boolean => !nearOnly || !centre || cell.index.every((value, axis) => value === centre[axis]);
  const drawn = cells.filter((cell) => cell.opacity > 0 && near(cell));
  if (drawn.length <= 1) return drawn.map(single);
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const cell of drawn) for (let axis = 0; axis < 3; axis += 1) {
    low[axis] = Math.min(low[axis], cell.index[axis]);
    high[axis] = Math.max(high[axis], cell.index[axis]);
  }
  const span = [high[0] - low[0] + 1, high[1] - low[1] + 1, high[2] - low[2] + 1] as [number, number, number];
  const central = drawn.filter((cell) => cell.central);
  const others = drawn.filter((cell) => !cell.central);
  const first = drawn.find((cell) => cell.index.every((value, axis) => value === low[axis]));
  const filled = span[0] * span[1] * span[2] === drawn.length && new Set(drawn.map((cell) => cell.index.join())).size === drawn.length;
  if (!filled || !first || central.length > 1 || others.some((cell) => cell.opacity !== others[0].opacity)) return drawn.map(single);
  const inner = central[0] ? central[0].index.map((value, axis) => value - low[axis]) as [number, number, number] : null;
  return [{ offset: first.offset, span, centre: inner, centreShare: central[0]?.opacity ?? 1, others: others[0]?.opacity ?? 1, opacity: 1 }];
}
