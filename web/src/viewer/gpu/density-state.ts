import type { DensityDrawing } from "../gl/density-adapter";
import type { Texture } from "three";
import { drawnSize, type DrawerContext, type FrameView, type Item } from "./drawer-context";

/** Exact dependencies of a retained density overlay. Unknown/moving GPU-only inputs disable reuse. With `seen` false, of what is drawn alone, wherever it is seen from. */
export function densityState(ctx: DrawerContext, items: readonly Item[], view: FrameView, seen = true): unknown[] | null {
  if (items.some(item => item.points)) return null;
  const state: unknown[] = seen ? [view.finestFields, ...drawnSize(view), view.width, view.height, view.tile?.left, view.tile?.top, nearOnly(view), ...view.projection.elements] : [];
  const placed = (item: Item) => (seen ? item.modelView.elements : []);
  const value = (v: unknown): boolean => {
    if (v === null || v === undefined || typeof v !== "object") { state.push(v); return true; }
    if ((v as Texture).isTexture) {
      const texture = v as Texture;
      state.push(texture, texture.version, ctx.writtenOf(texture)); return true;
    }
    const vector = v as { toArray?: () => unknown[] };
    if (vector.toArray) { state.push(...vector.toArray()); return true; }
    if (Array.isArray(v) || ArrayBuffer.isView(v)) {
      const array = v as ArrayLike<unknown>;
      if (array.length > 256) return false;
      for (let i = 0; i < array.length; i++) if (!value(array[i])) return false;
      return true;
    }
    return false;
  };
  for (const item of items) {
    if (item.kind === "density") {
      const drawing = item.material.userData.density as DensityDrawing;
      state.push(item.material.userData.finestFields, drawing, drawing.mode, drawing.style.color, drawing.style.opacity, ...placed(item), ...drawing.place.origin);
      if (drawing.generic) state.push(drawing.place.record, drawing.generic.labels.key, drawing.generic.palette.key,
        drawing.generic.secondary.key, drawing.generic.labelsTo.key, drawing.generic.paletteTo.key, drawing.generic.mix, drawing.generic.level);
      for (const cell of drawing.place.cells) state.push(...cell.offset, cell.opacity);
      if (drawing.place.plane) state.push(...drawing.place.plane.point, ...drawing.place.plane.normal);
      continue;
    }
    // Density is an overlay; other translucent objects never determine its opaque clipping.
    const m = item.material;
    if (m.transparent || !m.depthWrite || !m.depthTest || !m.colorWrite) continue;
    state.push(m, m.version, item.kind, item.count, item.partsWriter, ...placed(item),
      m.depthFunc, m.side, m.stencilWrite, m.stencilRef, m.stencilFunc, m.stencilFuncMask, m.stencilWriteMask,
      m.stencilFail, m.stencilZFail, m.stencilZPass);
    for (const [name, uniform] of Object.entries(m.uniforms)) {
      state.push(name); if (!value(uniform.value)) return null;
    }
    if (item.geometry) {
      state.push(item.geometry, item.geometry.drawRange.start, item.geometry.drawRange.count, item.geometry.index?.version);
      for (const [name, attribute] of Object.entries(item.geometry.attributes)) {
        state.push(name, attribute, "version" in attribute ? attribute.version : attribute.data.version);
      }
    }
  }
  return state;
}

export function sameDensityState(before: readonly unknown[] | null, after: readonly unknown[] | null): boolean {
  return Boolean(before && after && before.length === after.length && before.every((value, i) => Object.is(value, after[i])));
}

/** Whether a frame marches the density of the cell under study and its neighbours only: a moving frame drawn smaller (`gl/governor.ts`). */
export function nearOnly(view: FrameView): boolean {
  return (view.share ?? 1) < 1;
}
