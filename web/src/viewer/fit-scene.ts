import type { Cell, SceneDocument, Settings } from "../types";
import { originOffset } from "./origin";
import { measureFit, type FitSummary } from "./gl/viewer-fit";

/**
 * A scene's framing: the cells it draws and nothing else.
 *
 * Neither the atoms, the copies drawn past a face, the markers nor the shapes move it, so two equal cells are framed
 * at one size and in one place, whatever stands in them (user, 2026-11-10: "the display always depend on unit cell
 * and unit cell only (size, relative position, etc)"). `centralOnly` frames the central cells alone.
 */
export function cellFit(document: SceneDocument, settings: Settings, cells: readonly Cell[], centralOnly: boolean): FitSummary {
  const [a, b, c] = document.lattice.matrix;
  const origin = originOffset(document.lattice.matrix, settings);
  const framed = cells.filter((cell) => !centralOnly || cell.central);
  const offsets = framed.length ? framed.map((cell) => cell.offset) : [[0, 0, 0]];
  return measureFit((take) => {
    for (const offset of offsets) {
      for (let corner = 0; corner < 8; corner += 1) {
        const point = [0, 1, 2].map((axis) => origin[axis] + offset[axis] +
          (corner & 1 ? a[axis] : 0) + (corner & 2 ? b[axis] : 0) + (corner & 4 ? c[axis] : 0));
        take(point[0], point[1], point[2], 0);
      }
    }
  });
}
