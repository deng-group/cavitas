import type { AxisRepeat, Cell, CellIndex, LatticeDocument, Repeat, Vec3 } from "../types";
import { cellOffset } from "./math";

/**
 * The cell indices one axis contributes.
 *
 * `both` grows outwards from the cell under study, which keeps that cell in the
 * middle of the picture. The other two modes grow to one side of it, so a
 * surface or an interface can be shown without the cells behind it.
 */
export function repeatRange({ count, mode }: AxisRepeat): number[] {
  const length = Math.max(1, Math.round(count));
  if (mode === "positive") return Array.from({ length }, (_value, step) => step);
  if (mode === "negative") return Array.from({ length }, (_value, step) => step - length + 1);
  const low = -Math.floor((length - 1) / 2);
  return Array.from({ length }, (_value, step) => low + step);
}

export function cellKey(cell: CellIndex): string {
  return cell.join(",");
}

/**
 * Every drawn cell, with the cell under study first.
 *
 * That cell keeps full opacity and every other fades to `periodicOpacity`, so
 * the surrounding lattice reads as context rather than as more structure.
 */
export function drawnCells(
  lattice: LatticeDocument,
  repeat: Repeat,
  periodicOpacity: number,
): Cell[] {
  const cells: Cell[] = [];
  for (const first of repeatRange(repeat.a)) {
    for (const second of repeatRange(repeat.b)) {
      for (const third of repeatRange(repeat.c)) {
        const index: CellIndex = [first, second, third];
        const central = first === 0 && second === 0 && third === 0;
        cells.push({
          index,
          offset: cellOffset(lattice.matrix, index as unknown as Vec3),
          opacity: central ? 1 : periodicOpacity,
          central,
        });
      }
    }
  }
  return cells.sort((left, right) => Number(right.central) - Number(left.central));
}
