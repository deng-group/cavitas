import type { RegionGridDocument } from "../../types";
import { LABELLED, drawnLabels, fieldOf } from "./region-fields";

/**
 * `grid`'s field as the shaders read it when some of its regions are not drawn (`drawn`: per region number, 1 or 0), or the field itself when all are.
 *
 * Inside-ness is smoothed again from the points of the drawn regions alone, as the field's own is from every region's (`region-fields.ts`), and a point of a region that is not drawn holds no inside-ness and no number. So the march, the shading and the label vote read what is drawn with no test of their own, where each sample of such a frame looked four grid points up and tested each against a bitset; and the wall a hidden neighbour leaves is as smooth as any other, where emptying its points one by one left a stair at every grid step.
 */
export function drawnField(grid: RegionGridDocument, drawn: Uint8Array): Uint8Array {
  const field = fieldOf(grid);
  let at = 0;
  while (at < field.length && !(field[at] && !drawn[field[at + 1]])) at += 4;
  if (at >= field.length) return field;
  const { labels, shape, small } = drawnLabels(grid);
  const [n0, n1, n2] = shape;
  const size = n0 * n1 * n2;
  let inside = new Float32Array(size);
  let next = new Float32Array(size);
  for (let point = 0; point < size; point += 1) inside[point] = labels[point] && drawn[labels[point] & 255] ? 1 : 0;
  const strides = [n1 * n2, n2, 1];
  const counts = [n0, n1, n2];
  for (let pass = 0; pass < 6; pass += 1) {
    const stride = strides[pass % 3];
    const count = counts[pass % 3];
    for (let point = 0; point < size; point += 1) {
      const place = Math.floor(point / stride) % count;
      const below = place === 0 ? point + (count - 1) * stride : point - stride;
      const above = place === count - 1 ? point - (count - 1) * stride : point + stride;
      next[point] = 0.25 * inside[below] + 0.5 * inside[point] + 0.25 * inside[above];
    }
    [inside, next] = [next, inside];
  }
  const made = field.slice();
  for (let point = 0; point < size; point += 1) {
    if (drawn[field[4 * point + 1]]) {
      made[4 * point] = Math.round(255 * Math.max(inside[point], small[labels[point]] ? LABELLED : 0));
    } else {
      made[4 * point] = 0;
      made[4 * point + 1] = 0;
    }
  }
  return made;
}
