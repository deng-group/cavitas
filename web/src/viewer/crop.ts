/**
 * Trim the empty margin off a captured PNG.
 *
 * A canvas is the shape of the window it was drawn in, and a structure is not.
 * Framing a figure therefore leaves a band of nothing down two sides of it,
 * which a document then has to crop back out by hand — and which, in a
 * transparent capture, is invisible until the image is placed and the caption
 * underneath it turns out to sit an inch too low.
 *
 * What counts as nothing depends on how the capture was taken. Over a
 * transparent background it is alpha: anything the scene did not draw is
 * clear, and the test is exact. Over an opaque one the background is a colour,
 * so a pixel is empty when it is still that colour, within a tolerance that
 * covers the rounding a PNG's own quantisation introduces.
 *
 * The scan is a full pass over the pixels, which at four times print
 * resolution is a few tens of megabytes read once. That is a fraction of what
 * drawing the frame cost, and it happens after the canvas has been handed back
 * to the screen, so nothing on screen waits for it.
 */

/** How far a pixel may drift from the background and still count as background. */
const COLOUR_TOLERANCE = 10;

/** Alpha at or below which a pixel is taken for nothing at all. */
const CLEAR_ALPHA = 4;

export interface CropOptions {
  /** Whether the capture was taken over a cleared background. */
  transparent: boolean;
  /** The background colour, for deciding emptiness in an opaque capture. */
  background: string;
  /** Pixels of margin to leave around what was found, so nothing touches the edge. */
  padding?: number;
}

/** A CSS colour as the eight-bit channels a pixel buffer holds. */
function channelsOf(color: string): [number, number, number] {
  const canvas = window.document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return [255, 255, 255];
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
  return [red, green, blue];
}

/** Decode a data URI into something a canvas can draw. */
export function loadImage(uri: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("the captured image could not be read back"));
    image.src = uri;
  });
}

/** The smallest box holding every pixel the scene drew, or null if it drew none. */
function contentBox(
  width: number,
  height: number,
  empty: (offset: number) => boolean,
): { left: number; top: number; right: number; bottom: number } | null {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (empty(row + x * 4)) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  }
  return right < 0 ? null : { left, top, right, bottom };
}

/** The box, in the picture's own pixels, holding every pixel the scene drew; null if none. */
export function drawnBounds(
  picture: HTMLCanvasElement,
  options: CropOptions,
): { left: number; top: number; right: number; bottom: number } | null {
  const { width, height } = picture;
  const reader = picture.getContext("2d", { willReadFrequently: true });
  if (!reader || !width || !height) return null;
  const { data } = reader.getImageData(0, 0, width, height);
  const [red, green, blue] = options.transparent ? [0, 0, 0] : channelsOf(options.background);
  return contentBox(width, height, options.transparent
    ? (offset) => data[offset + 3] <= CLEAR_ALPHA
    : (offset) =>
        Math.abs(data[offset] - red) <= COLOUR_TOLERANCE &&
        Math.abs(data[offset + 1] - green) <= COLOUR_TOLERANCE &&
        Math.abs(data[offset + 2] - blue) <= COLOUR_TOLERANCE);
}

/**
 * Return the same PNG with its empty margin removed, or the original unchanged.
 *
 * An image that is empty from edge to edge — a scene scrolled out of view, or a
 * capture taken before anything was drawn — is handed back as it came rather
 * than cropped to nothing, because a zero-by-zero PNG is not a file anyone can
 * open and a blank one at least says what happened.
 */
export async function cropPng(uri: string, options: CropOptions): Promise<string> {
  const image = await loadImage(uri);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!width || !height) return uri;

  const source = window.document.createElement("canvas");
  source.width = width;
  source.height = height;
  const reader = source.getContext("2d", { willReadFrequently: true });
  if (!reader) return uri;
  reader.drawImage(image, 0, 0);

  const { data } = reader.getImageData(0, 0, width, height);
  const [red, green, blue] = options.transparent ? [0, 0, 0] : channelsOf(options.background);
  const empty = options.transparent
    ? (offset: number) => data[offset + 3] <= CLEAR_ALPHA
    : (offset: number) =>
        Math.abs(data[offset] - red) <= COLOUR_TOLERANCE &&
        Math.abs(data[offset + 1] - green) <= COLOUR_TOLERANCE &&
        Math.abs(data[offset + 2] - blue) <= COLOUR_TOLERANCE;

  const box = contentBox(width, height, empty);
  if (!box) return uri;

  const padding = Math.max(0, Math.round(options.padding ?? 0));
  const left = Math.max(0, box.left - padding);
  const top = Math.max(0, box.top - padding);
  const cropped = Math.min(width - 1, box.right + padding) - left + 1;
  const deep = Math.min(height - 1, box.bottom + padding) - top + 1;
  if (cropped >= width && deep >= height) return uri;

  const output = window.document.createElement("canvas");
  output.width = cropped;
  output.height = deep;
  const painter = output.getContext("2d");
  if (!painter) return uri;
  // A transparent capture must stay transparent, so the destination is left
  // cleared rather than filled: only the pixels the scene drew are copied over.
  painter.drawImage(source, -left, -top);
  return output.toDataURL("image/png");
}
