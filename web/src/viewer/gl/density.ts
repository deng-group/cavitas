import type { WebGLRenderer } from "three";

/** The most device pixels per CSS pixel a host may ask a canvas for. */
const HOST_DENSITY_MAX = 8;

let hostDensity: number | null = null;
const hostDensityWatchers = new Set<() => void>();

/**
 * The density a host page asks every canvas of this page to draw at, or null to give the choice back.
 *
 * A board that zooms in enlarges the frame holding this page with a CSS transform, which the page cannot see: its
 * window keeps its size and its `devicePixelRatio`, and the browser stretches the canvas's pixels to the enlarged box,
 * so the viewer turns blurred. The board knows the density the frame is shown at and says so (`{board: "density"}`,
 * `static/player.ts`); every page canvas is fitted to it at once, and to its own choice again when the host sends null.
 */
export function setHostDensity(density: number | null): void {
  const next = typeof density === "number" && Number.isFinite(density) && density > 0 ? Math.min(density, HOST_DENSITY_MAX) : null;
  if (next === hostDensity) return;
  hostDensity = next;
  for (const watcher of hostDensityWatchers) watcher();
}

/** Run `watcher` whenever the host's density changes; returns the way to stop. */
export function whenHostDensityChanges(watcher: () => void): () => void {
  hostDensityWatchers.add(watcher);
  return () => hostDensityWatchers.delete(watcher);
}

/** A page this small, in CSS pixels squared, is drawn at full density whatever part of the screen it is. */
const SMALL_PAGE = 800 * 600;

/**
 * How many device pixels a canvas draws per CSS pixel.
 *
 * Past two, a denser buffer costs its whole area in fill and shows nothing an
 * eye can find in a molecule; and a canvas holding a small part of the screen,
 * as each of four panes does, is drawn at one and a half. A saved picture asks
 * for its own resolution and is not drawn through this. A host that enlarges
 * the page (`setHostDensity`) decides instead, since the screen then shows
 * more of the canvas's pixels than the page's own size suggests.
 *
 * `page` is what the panes of one page span together, in CSS pixels squared: a
 * window no larger than `SMALL_PAGE` is drawn at two, since all of it costs less
 * than one pane of a large one, and the app opens at such a size.
 */
export function drawingRatio(width: number, height: number, page = Infinity): number {
  if (hostDensity !== null) return hostDensity;
  const device = window.devicePixelRatio || 1;
  const screenArea = (window.screen?.width || width) * (window.screen?.height || height);
  const small = width * height < 0.5 * screenArea && page > SMALL_PAGE;
  return Math.min(device, small ? 1.5 : 2);
}

/**
 * The device pixels a viewer's picture spans: its own canvas's buffer, or, for a pane of a split page (`paneRatio` not
 * null), the pane's box in CSS pixels at the density its page's canvas draws at (`gl/shared.ts`), which is the one
 * `drawingRatio` gives a lone viewer of the largest pane's size, the host's when it sets one, lowered where the
 * browser's buffer would not hold it (`sizeWithinBuffer`). A pane's own canvas is only what it is laid out by, one
 * buffer pixel per CSS pixel; WebGPU drew a split's panes at that size, at one device pixel per CSS pixel on a
 * density-2 screen and under any host density. *(user, 2026-12-10: "the split view cavitas viewer seems to be provided
 * too low resolution")*
 */
export function drawnPixels(canvas: { width: number; height: number }, paneRatio: number | null): { width: number; height: number } {
  if (paneRatio === null) return { width: canvas.width, height: canvas.height };
  return { width: Math.max(1, Math.round(canvas.width * paneRatio)), height: Math.max(1, Math.round(canvas.height * paneRatio)) };
}

/** The longest side of a WebGPU canvas on every card, and the most pixels Chromium gives a WebGL one (5760 squared), which a canvas with no context is held to as well. */
const SIDE_MAX = 8192;
const AREA_MAX = 5760 * 5760;

/** Size `canvas`, which has no context, as `sizeWithinBuffer` sizes a renderer's: its element, and its pixels at `ratio` or the density a buffer would hold. */
export function sizeWithoutContext(canvas: HTMLCanvasElement, width: number, height: number, ratio: number): void {
  const fits = Math.min(ratio, SIDE_MAX / width, SIDE_MAX / height, Math.sqrt(AREA_MAX / (width * height)));
  canvas.width = Math.max(1, Math.floor(width * fits));
  canvas.height = Math.max(1, Math.floor(height * fits));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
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
