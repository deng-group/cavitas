/**
 * A tiled picture drawn by WebGPU (`gpu/backend.ts` `tiledPicture`): the frame WebGL laid once is drawn again tile by
 * tile at the picture's size, each tile copied from the WebGPU canvas in the task it was drawn in. A picture with
 * screen effects has each tile drawn with as much of the picture round it as they read, and only the tile copied.
 */
import { stitched } from "../gl/tiles";
import { AO_BLOCK, effectsReach } from "./screen-effects-view";
import type { Drawer, FrameView, Item } from "./drawer";

/**
 * The picture of `laid` at `across` x `down` device pixels, drawn in tiles of at most `tileSize` a side.
 * @param drawer the WebGPU drawer
 * @param canvas the canvas it draws on
 * @param laid the items and view of the last frame it drew
 * @param restore called once the tiles are drawn, or one failed: draws the frame on screen again
 * @returns the assembled picture
 */
export function webGpuTiles(drawer: Drawer, canvas: HTMLCanvasElement, laid: { items: Item[]; view: FrameView },
  across: number, down: number, tileSize: number, restore: () => void): HTMLCanvasElement {
  const { items } = laid, view = { ...laid.view, width: across, height: down }, reach = effectsReach(view);
  const before = (at: number): number => (reach ? Math.max(0, Math.floor((at - reach) / AO_BLOCK) * AO_BLOCK) : at);
  try {
    return stitched(across, down, tileSize, (tile, painter) => {
      const left = before(tile.left), top = before(tile.top);
      const width = Math.min(across, tile.left + tile.width + reach) - left, height = Math.min(down, tile.top + tile.height + reach) - top;
      drawer.draw(items, { ...view, tile: { left, top, width, height } }, true);
      painter.drawImage(canvas, tile.left - left, tile.top - top, tile.width, tile.height, tile.left, tile.top, tile.width, tile.height);
    });
  } finally {
    restore();
  }
}
