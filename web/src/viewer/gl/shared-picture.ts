import { Color, SRGBColorSpace, WebGLRenderTarget, type Scene, type Camera, type WebGLRenderer } from "three";

/**
 * One exact picture of a pane that draws into its page's canvas, as PNG.
 *
 * Drawn into a multisampled target the size the pane draws at and read back,
 * because the page's canvas holds every pane and is not this pane's to read.
 * The target is taken for a display's, as `gl/refine.ts` explains, so three's
 * own materials are encoded the way they are on screen.
 */
export function snapshotOf(
  webgl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  ground: { color: string; alpha: number },
  size: { width: number; height: number },
): HTMLCanvasElement {
  const target = captureTarget(size);
  const clearColor = webgl.getClearColor(new Color());
  const clearAlpha = webgl.getClearAlpha();
  const clears = webgl.autoClear;
  webgl.setRenderTarget(target);
  webgl.setClearColor(ground.color, ground.alpha);
  webgl.autoClear = true;
  webgl.render(scene, camera);
  webgl.setRenderTarget(null);
  webgl.setClearColor(clearColor, clearAlpha);
  webgl.autoClear = clears;
  try {
    return pictureOf(webgl, target, ground, size);
  } finally {
    target.dispose();
  }
}

/** A multisampled target a pane's picture is drawn into, taken for a display's as `gl/refine.ts` explains. */
export function captureTarget(size: { width: number; height: number }): WebGLRenderTarget {
  const target = new WebGLRenderTarget(size.width, size.height, { samples: 4, stencilBuffer: true, depthBuffer: true });
  target.texture.colorSpace = SRGBColorSpace;
  target.texture.internalFormat = "RGBA8";
  (target as WebGLRenderTarget & { isXRRenderTarget: boolean }).isXRRenderTarget = true;
  return target;
}

/** The target's pixels as a canvas: rows the right way up, and colour straight where the ground is clear. */
export function pictureOf(webgl: WebGLRenderer, target: WebGLRenderTarget, ground: { alpha: number }, size: { width: number; height: number }): HTMLCanvasElement {
  const pixels = new Uint8Array(size.width * size.height * 4);
  webgl.readRenderTargetPixels(target, 0, 0, size.width, size.height, pixels);
  const canvas = window.document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const painter = canvas.getContext("2d")!;
  const image = painter.createImageData(size.width, size.height);
  // Rows come back bottom first.
  for (let row = 0; row < size.height; row += 1) {
    image.data.set(pixels.subarray((size.height - 1 - row) * size.width * 4, (size.height - row) * size.width * 4), row * size.width * 4);
  }
  // Over a clear ground the target holds colour premultiplied by coverage, and an image's colour is straight.
  if (ground.alpha < 1) {
    const data = image.data;
    for (let offset = 0; offset < data.length; offset += 4) {
      const alpha = data[offset + 3];
      if (alpha === 0 || alpha === 255) continue;
      for (let channel = 0; channel < 3; channel += 1) data[offset + channel] = Math.min(255, Math.round((data[offset + channel] * 255) / alpha));
    }
  }
  painter.putImageData(image, 0, 0);
  return canvas;
}
