import { Vector3 } from "three";
import type { DensityDrawing } from "../gl/density-adapter";
import { densityBounds, windowSpan } from "../volume";
import { drawnSize, type FrameView, type Item } from "./drawer-context";

export type DensityRect = [number, number, number, number];
/** Conservative projected union of the same reference spans the scalar rays use. */
export function densityRect(items: readonly Item[], view: FrameView): DensityRect {
  const [width, height] = drawnSize(view), p = new Vector3();
  let left = width, top = height, right = 0, bottom = 0, padding = 0;
  for (const item of items) {
    if (item.kind !== "density") continue;
    const { place, mode } = item.material.userData.density as DensityDrawing;
    const margin = mode === "contours" ? 14 : 2;
    if (mode === "contours") padding = 14;
    const spans: [number[], number[]][] = item.material.userData.densitySpans ?? densityBounds(place.record, place.lattice.inverse);
    for (const span of spans) {
      const [low, high] = windowSpan(...span, place.origin), m = place.lattice.matrix;
      for (const cell of place.cells) {
        if (cell.opacity <= 0) continue;
        for (let bits = 0; bits < 8; bits++) {
          const f = low.map((v, a) => bits & (1 << a) ? high[a] : v);
          p.set(...[0, 1, 2].map(a => f[0] * m[0][a] + f[1] * m[1][a] + f[2] * m[2][a] + cell.offset[a]) as [number, number, number]);
          p.applyMatrix4(item.modelView);
          if (p.z >= 0) return [0, 0, width, height];
          p.applyMatrix4(view.projection);
          const x = (p.x + 1) * view.width / 2 - (view.tile?.left ?? 0);
          const y = (1 - p.y) * view.height / 2 - (view.tile?.top ?? 0);
          left = Math.min(left, x - margin); right = Math.max(right, x + margin);
          top = Math.min(top, y - margin); bottom = Math.max(bottom, y + margin);
        }
      }
    }
  }
  // A contour tile keeps neighbouring hit pixels; only its scene draw is clipped to the tile.
  const l = view.tile ? Math.min(padding, view.tile.left) : 0, t = view.tile ? Math.min(padding, view.tile.top) : 0;
  const r = view.tile ? Math.min(padding, view.width - view.tile.left - width) : 0;
  const b = view.tile ? Math.min(padding, view.height - view.tile.top - height) : 0;
  const x = Math.max(-l, Math.min(width + r, Math.floor(left))), y = Math.max(-t, Math.min(height + b, Math.floor(top)));
  return [x, y, Math.max(0, Math.min(width + r, Math.ceil(right)) - x), Math.max(0, Math.min(height + b, Math.ceil(bottom)) - y)];
}
