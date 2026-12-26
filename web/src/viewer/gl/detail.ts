
import { type Object3D } from "three";

import type { Positions } from "./positions";

import type { Detail, DetailContext } from "./detail-context";
import { detailGeometry } from "./detail-geometry";
import { detailMeasure } from "./detail-measure";
import { detailPlan } from "./detail-plan";
import { detailHandle } from "./detail-handle";
import { ownShape } from "../../lib/own-shape";
import { holdDetailContext, type PreparedGeometry } from "./prepared-geometry";
export type { DetailView, DetailPlan, DetailGroup, Detail } from "./detail-context";
export { BRICK, LEVEL } from "./detail-context";

export function detailFor(reference: ArrayLike<number>, positions: Positions, space: Object3D, tiles?: Int32Array, prepared?: PreparedGeometry): Detail {
  const ctx = ownShape<DetailContext>({ reference, positions, space, tiles, prepared, widened: 1, buries: true });
  Object.defineProperties(ctx, detailGeometry(ctx));
  Object.defineProperties(ctx, detailMeasure(ctx));
  Object.defineProperties(ctx, detailPlan(ctx));
  ctx.handle = detailHandle(ctx);
  holdDetailContext(ctx.handle, ctx);
  return ctx.handle;
}
