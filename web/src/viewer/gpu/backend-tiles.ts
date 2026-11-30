/**
 * A tiled picture drawn by WebGPU (`gpu/backend.ts` `tiledPicture`): the frame WebGL laid once is drawn again tile by
 * tile at the picture's size, each tile copied from the WebGPU canvas in the task it was drawn in.
 */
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
  const output = window.document.createElement("canvas");
  output.width = across;
  output.height = down;
  const painter = output.getContext("2d");
  if (!painter) throw new Error("the browser could not allocate the still's output canvas");
  const { items, view } = laid;
  try {
    for (let top = 0; top < down; top += tileSize) {
      for (let left = 0; left < across; left += tileSize) {
        const tile = { left, top, width: Math.min(tileSize, across - left), height: Math.min(tileSize, down - top) };
        drawer.draw(items, { ...view, width: across, height: down, tile }, true);
        painter.drawImage(canvas, left, top);
      }
    }
  } finally {
    restore();
  }
  return output;
}
