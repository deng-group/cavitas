import { drawnSize, type DrawerContext, type FrameView, type Item } from "./drawer-context";

/**
 * Where a tile of a larger picture is drawn from (`gpu/backend-tiles.ts`). Its passes keep the whole picture's viewport,
 * moved so the tile lies on the target, as WebGL's tiles do (`gl/tiles.ts`): each vertex lands on the pixel it has in the
 * whole picture. Moved by the vertex shader instead (`onTile`), a line crossing the tile's edge is cut there by a card
 * without a guard band, and what is left of it is rounded onto the pixels again.
 */

/** The largest viewport side `device` lets hang over its target, 0 where it lets none: browsers before 2025 refuse one. */
export async function overhangOf(device: GPUDevice): Promise<number> {
  device.pushErrorScope("validation");
  const encoder = device.createCommandEncoder();
  const target = device.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT });
  const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "discard" }] });
  pass.setViewport(-1, -1, 3, 3, 0, 1);
  pass.end();
  encoder.finish();
  const refused = await device.popErrorScope();
  target.destroy();
  return refused ? 0 : device.limits.maxTextureDimension2D;
}

/** Whether the tile of `view` is drawn through the whole picture's viewport. The points path and the splats place their own pixels. */
export const overhangs = (ctx: DrawerContext, items: readonly Item[], view: FrameView): boolean =>
  Boolean(view.tile) && Math.max(view.width, view.height) <= ctx.overhang && !ctx.splatter && !items.some((item) => item.points);

/** The viewport of the frame's passes: the picture's, whole or hung over its tile, or the target's own. */
export const viewportOf = (view: FrameView, hung: boolean): [number, number, number, number] =>
  hung ? [-view.tile!.left, -view.tile!.top, view.width, view.height] : [0, 0, ...drawnSize(view)];
