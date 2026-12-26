import type { WebGLRenderer } from "three";

/** One tile of a picture, in the picture's pixels, y down. */
export interface Tile {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/**
 * A picture `across` by `down` pixels put together from tiles of at most `tileSize` a side: `draw` draws each one and
 * paints it at its place.
 */
export function stitched(across: number, down: number, tileSize: number, draw: (tile: Tile, painter: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const output = window.document.createElement("canvas");
  output.width = across;
  output.height = down;
  const painter = output.getContext("2d");
  if (!painter) throw new Error("the browser could not allocate the still's output canvas");
  for (let top = 0; top < down; top += tileSize) {
    for (let left = 0; left < across; left += tileSize) {
      draw({ left, top, width: Math.min(tileSize, across - left), height: Math.min(tileSize, down - top) }, painter);
    }
  }
  return output;
}

/**
 * The GL viewport that draws `tile` into the bottom-left corner of a buffer: the *same* projection as the full picture.
 * A smaller viewport shifted under the framebuffer gives the tile its full-picture pixels without a second projection
 * rounding a tangent atom's edge onto the next pixel. An edge tile stands in the corner GL counts from, so its viewport
 * is the one a buffer of its own size gave it: moved to the top instead, five pixels came out a level apart.
 */
export const tileViewport = (tile: Tile, across: number, down: number): [number, number, number, number] =>
  [-tile.left, tile.top + tile.height - down, across, down];

/**
 * A picture drawn tile by tile in the renderer's own drawing buffer, which is left at a tile's size. One buffer serves
 * every tile, and an edge tile copies only its corner of it: a buffer resized for an edge tile was a second allocation,
 * held beside the first until the GPU process collected it.
 */
export function tiledThroughBuffer(webgl: WebGLRenderer, across: number, down: number, tileSize: number, draw: () => void): HTMLCanvasElement {
  const width = Math.min(tileSize, across);
  const height = Math.min(tileSize, down);
  // Size and density set together. `setPixelRatio` resizes the canvas at the size it last had, so moving the density on
  // its own allocates a buffer of the wrong size: restoring density 2 after a 3000 x 2000 tile made a 6000 x 4000 one.
  webgl.setDrawingBufferSize(width, height, 1);
  const gl = webgl.getContext();
  if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height)
    throw new Error(`the browser could not allocate a ${width} x ${height} still tile`);
  return stitched(across, down, tileSize, (tile, painter) => {
    webgl.setViewport(...tileViewport(tile, across, down));
    draw();
    painter.drawImage(webgl.domElement, 0, height - tile.height, tile.width, tile.height, tile.left, tile.top, tile.width, tile.height);
  });
}
