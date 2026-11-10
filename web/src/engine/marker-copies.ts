import type { Mat3, Vec3 } from "../types";
import { cellKey } from "../lib/cells";
import { add, cellOffset } from "../lib/math";
export interface MarkerCell {
  index: readonly [number, number, number];
  offset: Vec3;
  central: boolean;
}
export interface MarkerCopy {
  center: Vec3; opacity: number; color: string; labelled: boolean; borderOpacity: number; borderWidth: number;
  area?: { radius: number; points: Vec3[] };
}
export interface CopyStyle {
  boundary: boolean; periodic: boolean; labelPeriodic: boolean;
  opacity: number; borderOpacity: number; borderWidth: number;
  imageOpacity: number | null; imageBorderOpacity: number | null; imageBorderWidth: number | null;
  contextOpacity: number;
}
/** Repeat one element's prepared style. Boundary images keep strength; context images share the cell fade. */
export function markerCopies(base: Vec3, images: readonly (readonly number[])[], matrix: Mat3,
  cells: readonly MarkerCell[], color: string, options: CopyStyle): MarkerCopy[] {
  const drawn = new Set(cells.map(cell => cellKey(cell.index as Vec3)));
  const markers: MarkerCopy[] = [];
  markers.push({
    center: base,
    opacity: options.opacity,
    color,
    labelled: true,
    borderOpacity: options.borderOpacity,
    borderWidth: options.borderWidth,
  });

  if (options.boundary) {
    const occupiedCells = options.periodic ? drawn : new Set(["0,0,0"]);
    for (const image of images) {
      if (occupiedCells.has(image.join(","))) continue;
      const offset = cellOffset(matrix, image as unknown as Vec3);
      markers.push({
        center: add(base, offset),
        opacity: options.opacity,
        color,
        labelled: true,
        borderOpacity: options.borderOpacity,
        borderWidth: options.borderWidth,
      });
    }
  }
  if (options.periodic) {
    const imageOpacity =
      options.imageOpacity ?? options.opacity * options.contextOpacity;
    const fade = options.opacity > 0 ? imageOpacity / options.opacity : 0;
    const border = options.imageBorderOpacity ?? options.borderOpacity * fade;
    const width = options.imageBorderWidth ?? options.borderWidth;
    for (const cell of cells) {
      if (cell.central) continue;
      markers.push({
        center: add(base, cell.offset),
        opacity: imageOpacity,
        color,
        labelled: options.labelPeriodic,
        borderOpacity: border,
        borderWidth: width,
      });
    }
  }
  return markers;
}
