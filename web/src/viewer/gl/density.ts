import type { WebGLRenderer } from "three";

/**
 * How many device pixels a canvas draws per CSS pixel.
 *
 * Past two, a denser buffer costs its whole area in fill and shows nothing an
 * eye can find in a molecule; and a canvas holding a small part of the screen,
 * as each of four panes does, is drawn at one and a half. A saved picture asks
 * for its own resolution and is not drawn through this.
 */
export function drawingRatio(width: number, height: number): number {
  const device = window.devicePixelRatio || 1;
  const screenArea = (window.screen?.width || width) * (window.screen?.height || height);
  const small = width * height < 0.5 * screenArea;
  return Math.min(device, small ? 1.5 : 2);
}

/**
 * Size a renderer's canvas, at a lower density if the browser will not hold it.
 *
 * A browser caps a drawing buffer's area and quietly hands back a smaller
 * buffer than the canvas asked for, while three keeps the viewport at the
 * canvas's size. The scene then comes out enlarged and shifted against every
 * CSS-pixel position -- 4 % and several points at a device ratio of 5 on a
 * 1200 px window (buffer 5760 for a 6000 canvas), which moved a picture's
 * arrows off their atoms. The density drops until the buffer holds the canvas.
 */
export function sizeWithinBuffer(webgl: WebGLRenderer, width: number, height: number): void {
  webgl.setSize(width, height, true);
  const gl = webgl.getContext();
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const canvas = webgl.domElement;
    if (gl.drawingBufferWidth >= canvas.width && gl.drawingBufferHeight >= canvas.height) return;
    const fits = Math.floor(Math.min(gl.drawingBufferWidth / width, gl.drawingBufferHeight / height) * 1000) / 1000;
    // A lost context reports a buffer of nothing; there is no density to fall back to.
    if (!(fits > 0)) return;
    webgl.setPixelRatio(fits);
    webgl.setSize(width, height, true);
  }
}
