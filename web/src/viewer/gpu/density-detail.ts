import { Matrix3 } from "three";
import { htmlBoot } from "../../state/html-boot";
import type { DensityDrawing } from "../gl/density-adapter";
import { fieldLevel } from "../field-projection";
import type { FrameView, Item } from "./drawer-context";
import { densityPyramid } from "./density-pyramid";

export function densityDetail(item: Item, view: FrameView) {
  const { place } = item.material.userData.density as DensityDrawing;
  const pyramid = densityPyramid(place.record);
  const inverse = new Matrix3().set(...place.lattice.inverse.flat() as [number,number,number,number,number,number,number,number,number]).transpose();
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const cell of place.cells.filter(cell => cell.opacity > 0)) for (let a = 0; a < 3; a++) {
    const e = inverse.elements, f = e[a] * cell.offset[0] + e[a + 3] * cell.offset[1] + e[a + 6] * cell.offset[2] + place.origin[a];
    low[a] = Math.min(low[a], f); high[a] = Math.max(high[a], f + 1);
  }
  const level = fieldLevel(pyramid.map(l => l.shape), inverse, item.modelView, view.projection, view.width, view.height, low, high,
    view.finestFields || item.material.userData.finestFields || Boolean(view.tile) || htmlBoot("__CAVITAS_FIELD_DETAIL__") === false);
  const bytes = pyramid.map(l => l.data.byteLength + l.ranges.voxels.byteLength + l.ranges.bricks.byteLength);
  item.material.userData.fieldDetail = { kind: "density", levels: [level], shapes: [pyramid[level].shape], bytes, cpuBytes: bytes, gpuBytes: bytes };
  item.material.userData.densitySpans = pyramid[level].spans;
  return { pyramid, selected: pyramid[level], inverse };
}
