import { rootOf } from "../state/runtime";
import { readableInk } from "../lib/color";
import { TITLE_TYPE } from "../lib/title-type";
import { drawnBounds } from "./crop";
import { legendCorner, type LegendInk } from "./arrow-legend";
import type { Block } from "./legend/blocks";
import type { Rect, Square } from "./axes-layout";
import type { Viewer } from "./gl/viewer";
import { panned } from "./gl/camera-math";
import { NO_LENS } from "./lens";

export interface ScreenshotOptions {
  scale: number;
  transparent: boolean;
  background: string;
  /** The alpha the live canvas clears to, given back once the capture is done: 0 while the background is not painted. */
  ground?: number;
  /** Whether to trim the empty margin the window's shape leaves around the scene. */
  crop?: boolean;
  /** The caption to burn into the image, if the scene carries one. */
  title?: string;
  /**
   * The air a cropped capture keeps around what it drew, in CSS pixels.
   *
   * Cropping to the exact bounding box puts the outermost atom's antialiased
   * edge against the file's edge, which reads as a clipped sphere wherever the
   * image is placed. A few pixels of nothing is enough for the silhouette to
   * close; `imageMargin` is how many.
   */
  margin?: number;
  /** Whatever else the figure carries beside the scene: the axis display. */
  overlay?: Overlay;
  /**
   * Where the lattice box's middle stands across the canvas, in CSS pixels, to
   * widen a cropped picture until that middle is the picture's; null leaves
   * the crop as tight as it comes.
   */
  centre?: number | null;
  /**
   * The motion arrows and labels, planned when asked in the canvas the picture
   * is shot from and measured in CSS pixels of the page at `across` wide, then
   * inked at `pixels` picture pixels per one of those.
   */
  marks?: (across: number) => Marked | null;
  /**
   * CSS pixels an uncropped picture gains on its left and right, the same for
   * every frame, so an outside legend stands beside the structure rather than
   * being pushed over it; for a sequence its caller trims to one box afterwards.
   */
  room?: number;
  /**
   * The key `legend=` asks for, measured at a page `across` CSS pixels wide:
   * the picture is then that key alone, and the scene is not drawn at all.
   * Told where the key stood once it is drawn.
   */
  legend?: (across: number) => { block: Block | null; drawn(): void } | null;
  /**
   * Device pixels per CSS pixel to draw at, in place of the screen's own: a page opened at density one, whose
   * opening draws are cheap, can still be captured at print density.
   */
  density?: number;
  /** Fit the painted scene inside the uncropped picture's margin. */
  fill?: boolean;
  /** The viewer's existing whole-scene fit, used before measured fill. */
  fitScene?: () => void;
  /** Internal comparison hook: force tiles smaller than the normal safe side. */
  tileSize?: number;
  /**
   * What the picture holds: everything (`"all"`), the scene without the axis display (`"scene"`), or the axis
   * display alone (`"axes"`), cut to its own square and the scene never drawn. A script that sets the display
   * apart from the structure takes both from one page.
   */
  part?: "all" | "scene" | "axes";
}

/** A picture's motion marks, and the legend saying what they mean. */
export interface Marked {
  ink(painter: CanvasRenderingContext2D, pixels: number): void;
  legend: LegendInk | null;
  /** Told where the legend stood, in CSS pixels on the uncropped picture. */
  placed(left: number, top: number): void;
}

/** Something inked past the scene, which a crop keeps, in picture pixels. */
interface Piece {
  left: number;
  top: number;
  right: number;
  bottom: number;
  draw(painter: CanvasRenderingContext2D, left: number, top: number): void;
}

/**
 * Something drawn over the scene at a place it chooses.
 *
 * `place` answers for the canvas as it stands. `outside`, when present, says
 * that in a cropped picture it stands instead diagonally past one corner of
 * what the scene drew, `gap` CSS pixels clear of the outermost atoms on both
 * sides -- measured from what it paints, not from its square.
 */
export interface Overlay {
  place(): Square;
  outside?: { corner: string; gap: number };
  draw(painter: CanvasRenderingContext2D, square: Square): Promise<void>;
}

/**
 * Where and how the caption is set: the title component's own type, in the
 * page's face and ink, standing where the row of corner buttons begins, since a
 * picture carries none of them.
 */
interface Caption {
  words: string;
  font: string;
  tracking: string;
  ink: string;
  /** Left edge and vertical centre on an uncropped capture, in CSS pixels. */
  x: number;
  y: number;
}

function caption(host: HTMLElement, words: string, background: string): Caption {
  const probe = (length: string): number => {
    const ruler = window.document.createElement("div");
    ruler.style.cssText = `position:absolute;visibility:hidden;width:${length}`;
    host.appendChild(ruler);
    const measured = ruler.getBoundingClientRect().width;
    ruler.remove();
    return measured;
  };
  const corner = probe("var(--corner-x)");
  const face = getComputedStyle(window.document.body).fontFamily || "sans-serif";
  const ink =
    getComputedStyle(rootOf(host)).getPropertyValue("--color-ink").trim() ||
    readableInk(background);
  return {
    words,
    font: `${TITLE_TYPE.weight} ${TITLE_TYPE.size}px ${face}`,
    tracking: TITLE_TYPE.tracking,
    ink,
    x: corner + probe("calc(var(--spacing) * 3)"),
    y: corner + probe("var(--corner-btn)") / 2,
  };
}

/**
 * Capture the live camera as a PNG data URI.
 *
 * Rotations, zoom and framing made with the mouse are preserved, because the
 * capture is of the canvas as it stands rather than of a scene rebuilt from the
 * settings. A scale above one enlarges the canvas for the capture alone and
 * puts it back afterwards, so a figure can be exported at print resolution
 * without the on-screen view changing size.
 *
 * A transparent capture is one draw over a clear ground; see `shoot`.
 *
 * The caption is drawn onto the captured image rather than into the scene. On
 * screen the title is an HTML field that can be clicked and retyped, which
 * nothing in a WebGL scene can be; an exported figure has no one to click it
 * and needs the words. Putting it on afterwards rather than into the frame is
 * also what lets a cropped capture keep it — a caption burnt into the canvas is
 * content like any other, so the crop cannot pass it, and a structure framed
 * right of centre came back with the title in one corner, the scene in the far
 * one, and the empty half of the window still between them.
 */
export async function capturePng(
  viewer: Viewer,
  host: HTMLElement,
  { scale, transparent, background, ground = 1, crop, title, margin = 8, overlay: display, centre = null, marks, room = 0, legend: key, density, part = "all", fill = false, fitScene: fitForCapture, tileSize = 2048 }: ScreenshotOptions,
): Promise<string> {
  await viewer.pictureReady();
  const width = host.clientWidth;
  const height = host.clientHeight;
  // A pane draws into the page's shared canvas at the density the page fitted it to, and its still is taken at that
  // density rather than the screen's. A larger one is drawn in tiles off the page's canvas, so its host keeps its size.
  const paneRatio = viewer.paneRatio();
  const inPane = paneRatio !== null;
  const ratio = density ?? paneRatio ?? (window.devicePixelRatio || 1);
  if (key) {
    // Measured in the face it is drawn in, so the face has to have arrived.
    await window.document.fonts?.ready;
    const asked = key(width);
    if (asked) return keyAlone(asked, scale * ratio, transparent ? null : background);
  }
  if (part === "axes") return display ? axesAlone(display, scale * ratio) : "";
  const overlay = part === "scene" ? undefined : display;
  if (fill && crop) throw new Error("fill=True needs the fixed, uncropped picture box");
  const enlarged = !inPane && scale !== 1 && width > 0 && height > 0;

  const words = title?.trim() ?? "";
  let marked: Marked | null = null;
  let captioned: Caption | null = null;
  let picture: HTMLCanvasElement;
  let resized = false;
  const originalView = fill ? viewer.getView() : null;
  // A picture is the camera's, never moved aside for a panel it does not show (`lens.ts`).
  const lens = viewer.lens();
  viewer.setLens(NO_LENS);
  // A saved picture is drawn at the screen's own density, or the one asked
  // for, which live drawing caps to keep a frame cheap.
  const resize = () => {
    viewer.resize(ratio);
    resized = true;
  };
  try {
    if (enlarged) {
      host.style.width = `${width * scale}px`;
      host.style.height = `${height * scale}px`;
      viewer.enlarged = scale;
      resize();
    }
    // Labels are measured in the face they are drawn in, so it has to have arrived.
    await window.document.fonts?.ready;
    if (fill) {
      viewer.resize(1);
      resized = true;
      fitForCapture?.();
      await fillScene(viewer, () => (inPane ? viewer.tiledPicture(width, height, tileSize) : viewer.picture()), width, height, margin, background, transparent);
    }
    // Arrows are planned here, in the canvas the picture is shot from, not on the
    // live canvas before it: an enlarged capture is a larger canvas, with marks
    // measured in the page's own CSS pixels, so it draws them as thick and merges
    // them as far as the page would. The drawing buffer's density moves no
    // projection, so a canvas of the page's own size is planned before it grows.
    marked = marks?.(width || host.clientWidth) ?? null;
    // A legend alone is all the picture holds, so the scene is never drawn for it
    // and the drawing buffer never grows: at density 5 that was a gigabyte of
    // multisampled canvas allocated, cleared and given back for nothing.
    if (marked?.legend?.place === "alone") return legendAlone(marked, marked.legend, scale * ratio, transparent ? null : background);
    const targetWidth = Math.round(width * scale * ratio);
    const targetHeight = Math.round(height * scale * ratio);
    // A pane at its own density and scale 1 is exactly its rectangle of the shared canvas, which is rounded to whole
    // pixels already.
    const asDrawn = scale === 1 && ratio === paneRatio;
    const tiled = !asDrawn && (inPane || targetWidth > tileSize || targetHeight > tileSize ||
      !Number.isInteger(width * scale * ratio) || !Number.isInteger(height * scale * ratio));
    // Even as drawn: the resize also fits the camera to the pane's size now, which a window behind other apps was
    // never told had changed (a picture skipping it came out stretched).
    if (inPane || !tiled) resize();
    captioned = words ? caption(host, words, background) : null;
    picture = await shoot(viewer, background, transparent ? 0 : 1, tiled ? { width: targetWidth, height: targetHeight, tileSize } : null);
    if (picture.width !== targetWidth || picture.height !== targetHeight)
      throw new Error(`still requested ${targetWidth} x ${targetHeight} pixels but the browser returned ${picture.width} x ${picture.height}`);
  } finally {
    if (originalView) viewer.setView(originalView);
    viewer.setLens(lens);
    viewer.setBackgroundColor(background, ground);
    if (enlarged) {
      host.style.width = "";
      host.style.height = "";
      viewer.enlarged = 1;
    }
    if (resized) {
      viewer.resize();
      viewer.draw();
    }
  }
  // Measured rather than assumed to be `scale`: a screen of higher density
  // captures more pixels per CSS pixel than the enlargement alone gives.
  const pixels = width > 0 ? picture.width / width : scale;
  marked?.ink(picture.getContext("2d")!, pixels);
  const widened = !crop && room > 0 && marked?.legend?.place === "outside";
  if (widened) picture = widen(picture, Math.round(room * pixels), transparent ? null : background);
  const legend = marked?.legend
    ? legendPiece(marked, marked.legend, picture, { transparent, background, crop: !!crop }, pixels, widened ? Math.round(room * pixels) : 0)
    : null;
  const inPixels = (square: Square): Square => ({
    left: square.left * pixels,
    top: square.top * pixels,
    size: square.size * pixels,
  });
  // The picture stays pixels from the two captures to here and is encoded
  // once: every step between used to write a PNG and read it straight back.
  if (!crop) {
    const painter = picture.getContext("2d")!;
    legend?.draw(painter, legend.left, legend.top);
    // The axis display and caption stand where they would on the canvas, which `room` has moved right.
    if (widened) painter.translate(Math.round(room * pixels), 0);
    if (overlay) await overlay.draw(painter, inPixels(overlay.place()));
    if (captioned) setCaption(painter, captioned, pixels);
    return picture.toDataURL("image/png");
  }
  const drawn = drawnBounds(picture, { transparent, background });
  if (!drawn) return picture.toDataURL("image/png");
  const square = overlay ? await standing(overlay, inPixels(overlay.place()), drawn, pixels) : null;
  const middle = centre === null ? null : centre * pixels;
  const trimmed = await cutOut(picture, drawn, square, margin * pixels, overlay, transparent ? null : background, middle, legend);
  return (captioned ? captionOnto(trimmed, captioned, pixels, margin, transparent ? null : background) : trimmed).toDataURL("image/png");
}

/**
 * Where an overlay stands in a cropped picture: past the corner it asks for,
 * its painted part `gap` clear of the drawn scene's left or right edge and of
 * its top or bottom edge, so it is beside the structure and covers none of it.
 */
async function standing(
  overlay: Overlay,
  square: Square,
  drawn: { left: number; top: number; right: number; bottom: number },
  pixels: number,
): Promise<Square> {
  if (!overlay.outside) return square;
  const inked = await inkedPart(overlay, { ...square, left: 0, top: 0 });
  if (!inked) return square;
  const { corner, gap } = overlay.outside;
  const clear = gap * pixels;
  return {
    size: square.size,
    left: corner.endsWith("left") ? drawn.left - clear - inked.right : drawn.right + 1 + clear - inked.left,
    top: corner.startsWith("top") ? drawn.top - clear - inked.bottom : drawn.bottom + 1 + clear - inked.top,
  };
}

/** The part of an overlay's square it paints, in the same pixels as the square. */
async function inkedPart(overlay: Overlay, square: Square): Promise<Rect | null> {
  const side = Math.max(1, Math.round(square.size));
  const scratch = window.document.createElement("canvas");
  scratch.width = side;
  scratch.height = side;
  const painter = scratch.getContext("2d");
  if (!painter) return null;
  await overlay.draw(painter, { left: 0, top: 0, size: side });
  const inked = drawnBounds(scratch, { transparent: true, background: "#000000" });
  return inked && {
    left: square.left + inked.left,
    top: square.top + inked.top,
    right: square.left + inked.right + 1,
    bottom: square.top + inked.bottom + 1,
  };
}

/**
 * The drawn scene and the overlay beside it, and the margin round both.
 *
 * The page is cut to the union of the two rather than cropped and then drawn
 * on, because the overlay may stand past the canvas's own edge, beside a
 * structure framed right up to it.
 */
async function cutOut(
  picture: HTMLCanvasElement,
  drawn: { left: number; top: number; right: number; bottom: number },
  square: Square | null,
  margin: number,
  overlay: Overlay | undefined,
  ground: string | null,
  middle: number | null,
  piece: Piece | null = null,
): Promise<HTMLCanvasElement> {
  // What the overlay actually paints inside its square: the triad at rest
  // fills its middle, and the crop should not keep the empty rest.
  const axes = overlay && square ? await inkedPart(overlay, square) : null;
  const inked = axes && piece ? unite(axes, piece) : axes ?? piece;
  let left = Math.floor(Math.min(drawn.left - margin, inked ? inked.left - margin : Infinity));
  const top = Math.floor(Math.min(drawn.top - margin, inked ? inked.top - margin : Infinity));
  let right = Math.ceil(Math.max(drawn.right + 1 + margin, inked ? inked.right + margin : -Infinity));
  if (middle !== null) {
    // Equal air either side of the lattice box: the nearer edge moves out.
    const half = Math.max(middle - left, right - middle);
    left = Math.floor(middle - half);
    right = Math.ceil(middle + half);
  }
  const bottom = Math.ceil(Math.max(drawn.bottom + 1 + margin, inked ? inked.bottom + margin : -Infinity));
  const canvas = window.document.createElement("canvas");
  canvas.width = right - left;
  canvas.height = bottom - top;
  const painter = canvas.getContext("2d");
  if (!painter) return picture;
  if (ground) {
    painter.fillStyle = ground;
    painter.fillRect(0, 0, canvas.width, canvas.height);
  }
  // Only the scene's own box is copied: whatever the canvas held outside it is
  // background, and past the canvas there is nothing to copy.
  const box = { x: drawn.left, y: drawn.top, w: drawn.right + 1 - drawn.left, h: drawn.bottom + 1 - drawn.top };
  const pad = Math.round(margin);
  const from = { x: Math.max(0, box.x - pad), y: Math.max(0, box.y - pad) };
  const to = { x: Math.min(picture.width, box.x + box.w + pad), y: Math.min(picture.height, box.y + box.h + pad) };
  painter.drawImage(picture, from.x, from.y, to.x - from.x, to.y - from.y, from.x - left, from.y - top, to.x - from.x, to.y - from.y);
  piece?.draw(painter, piece.left - left, piece.top - top);
  if (overlay && square) await overlay.draw(painter, { ...square, left: square.left - left, top: square.top - top });
  return canvas;
}

function unite(a: Rect, b: Rect): Rect {
  return { left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) };
}

/**
 * The legend stood against what the picture draws, marks included. A cropped
 * picture grows to keep it wherever it stands; an uncropped one keeps its size,
 * so the legend is held inside the canvas.
 */
function legendPiece(
  marked: Marked,
  legend: LegendInk,
  picture: HTMLCanvasElement,
  { transparent, background, crop }: { transparent: boolean; background: string; crop: boolean },
  pixels: number,
  shift: number,
): Piece | null {
  const drawn = drawnBounds(picture, { transparent, background });
  if (!drawn) return null;
  const width = legend.width * pixels;
  const height = legend.height * pixels;
  let [left, top] = legendCorner(legend, drawn, pixels);
  if (!crop) {
    left = Math.min(Math.max(0, left), picture.width - width);
    top = Math.min(Math.max(0, top), picture.height - height);
  }
  marked.placed((left - shift) / pixels, top / pixels);
  return { left, top, right: left + width, bottom: top + height, draw: (painter, x, y) => legend.draw(painter, x, y, pixels) };
}

/**
 * The legend by itself, `place: "alone"`: a canvas just its size at the picture's density, so a caller can set it
 * on a page of its own, at the size its type was asked for, apart from the structure.
 */
function legendAlone(marked: Marked, legend: LegendInk, pixels: number, ground: string | null): string {
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.ceil(legend.width * pixels);
  canvas.height = Math.ceil(legend.height * pixels);
  const painter = canvas.getContext("2d")!;
  if (ground) {
    painter.fillStyle = ground;
    painter.fillRect(0, 0, canvas.width, canvas.height);
  }
  legend.draw(painter, 0, 0, pixels);
  marked.placed(0, 0);
  return canvas.toDataURL("image/png");
}

/**
 * The key by itself: a canvas just its size at the picture's density, the
 * scene never drawn. A key that drew nothing is one transparent pixel, and
 * the page's readback says why.
 */
function keyAlone(key: { block: Block | null; drawn(): void }, pixels: number, ground: string | null): string {
  const canvas = window.document.createElement("canvas");
  canvas.width = key.block ? Math.ceil(key.block.width * pixels) : 1;
  canvas.height = key.block ? Math.ceil(key.block.height * pixels) : 1;
  const painter = canvas.getContext("2d")!;
  if (key.block && ground) {
    painter.fillStyle = ground;
    painter.fillRect(0, 0, canvas.width, canvas.height);
  }
  key.block?.draw(painter, 0, 0, pixels);
  key.drawn();
  return canvas.toDataURL("image/png");
}

/** `picture` with `side` pixels of ground added on its left and right. */
function widen(picture: HTMLCanvasElement, side: number, ground: string | null): HTMLCanvasElement {
  const canvas = window.document.createElement("canvas");
  canvas.width = picture.width + 2 * side;
  canvas.height = picture.height;
  const painter = canvas.getContext("2d");
  if (!painter) return picture;
  if (ground) {
    painter.fillStyle = ground;
    painter.fillRect(0, 0, canvas.width, canvas.height);
  }
  painter.drawImage(picture, side, 0);
  return canvas;
}

function setType(painter: CanvasRenderingContext2D, { font, tracking, ink }: Caption, scale: number): void {
  painter.font = font.replace(/(\d+(?:\.\d+)?)px/, (_whole, size) => `${Number(size) * scale}px`);
  painter.letterSpacing = tracking;
  painter.fillStyle = ink;
  painter.textBaseline = "middle";
}

/** The caption inside an uncropped image, where the corner's first button would stand. */
function setCaption(painter: CanvasRenderingContext2D, words: Caption, scale: number): void {
  setType(painter, words, scale);
  painter.fillText(words.words, words.x * scale, words.y * scale);
}

/**
 * One capture over `background` at `alpha`: 1 for an opaque picture, 0 for a
 * transparent one. `picture()` draws the scene exactly and reads it back in the
 * same task, so nothing is drawn before it: a frame drawn first and waited for
 * was a whole render of a 5760 px canvas thrown away.
 *
 * A transparent picture is one draw over a clear ground. Every material blends
 * its alpha as a surface laid over another (three's normal blending is
 * `ONE, ONE_MINUS_SRC_ALPHA` on the alpha channel), so the buffer holds each
 * pixel's coverage and its colour premultiplied by it, which the copy back
 * divides out. The fog and the veils take colour towards the scene's own
 * background setting, not towards the ground, so they are the same over any
 * ground. This replaced solving the alpha from two opaque captures, over black
 * and over white, which cost a second render and agreed with this to one level
 * in 255 on the slide pictures it was measured on (markers at half
 * opacity, outlines, fog on and off).
 */
async function shoot(
  viewer: Viewer, background: string, alpha: number,
  tile: { width: number; height: number; tileSize: number } | null = null,
): Promise<HTMLCanvasElement> {
  viewer.setBackgroundColor(background, alpha);
  return tile ? viewer.tiledPicture(tile.width, tile.height, tile.tileSize) : viewer.picture();
}

/** Fit what the scene actually paints, including atom radii, lattice lines and repeats. */
async function fillScene(viewer: Viewer, picture: () => Promise<HTMLCanvasElement>, width: number, height: number, margin: number, background: string, transparent: boolean): Promise<void> {
  if (!(width > 2 * margin + 2 && height > 2 * margin + 2)) throw new Error("the still box is too small for its margin");
  viewer.setBackgroundColor(background, transparent ? 0 : 1);
  const centreX = width / 2;
  const centreY = height / 2;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const probe = await picture();
    const box = drawnBounds(probe, { transparent, background });
    if (!box) throw new Error("the scene drew no content to fit");
    const leftGap = box.left;
    const rightGap = width - 1 - box.right;
    const topGap = box.top;
    const bottomGap = height - 1 - box.bottom;
    const limitingGap = Math.min(leftGap, rightGap, topGap, bottomGap);
    const centred = Math.abs((box.left + box.right + 1) / 2 - centreX) < 0.7 &&
      Math.abs((box.top + box.bottom + 1) / 2 - centreY) < 0.7;
    if (limitingGap >= margin - 0.5 && limitingGap <= margin + 2 && centred) return;
    const clipped = leftGap < 2 || rightGap < 2 || topGap < 2 || bottomGap < 2;
    const factor = clipped ? 0.65 : Math.min((width - 2 * margin - 2) / (box.right - box.left + 1),
      (height - 2 * margin - 2) / (box.bottom - box.top + 1));
    const view = viewer.getView();
    const depth = viewer.CAMERA_Z - view[3];
    const next = [...view];
    next[3] = viewer.CAMERA_Z - depth / factor;
    const dx = centreX - (centreX + ((box.left + box.right + 1) / 2 - centreX) * factor);
    const dy = centreY - (centreY + ((box.top + box.bottom + 1) / 2 - centreY) * factor);
    viewer.setView(panned(next, dx, dy, height));
  }
  throw new Error("the painted scene could not be fitted inside the still box");
}

/**
 * The axis display alone, the scene never drawn: a clear canvas covering its
 * square, which stands at the same fraction of a pixel as on the whole canvas,
 * so it rasterises as it would there.
 */
async function axesAlone(overlay: Overlay, pixels: number): Promise<string> {
  const square = overlay.place();
  const left = square.left * pixels;
  const top = square.top * pixels;
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.ceil(left - Math.floor(left) + square.size * pixels);
  canvas.height = Math.ceil(top - Math.floor(top) + square.size * pixels);
  await overlay.draw(canvas.getContext("2d")!, { left: left - Math.floor(left), top: top - Math.floor(top), size: square.size * pixels });
  return canvas.toDataURL("image/png");
}

/**
 * Put a caption above an image, widening it if the words are longer than it is.
 *
 * The band is added rather than drawn over, because a crop is tight by
 * definition: there is no empty corner left inside it to put a title in without
 * covering an atom. The words start at the crop's own margin, level with the
 * content's edge, and the band is the type's size plus that margin either side.
 *
 * Over a transparent capture nothing is filled in behind the text, so it lands
 * on whatever the image is placed on; over an opaque one the band is the
 * picture's own `ground`, or a dark figure would come back with a white strip
 * across its top.
 */
function captionOnto(
  image: HTMLCanvasElement,
  words: Caption,
  scale: number,
  margin: number,
  ground: string | null,
): HTMLCanvasElement {
  const inset = margin * scale;
  const measure = window.document.createElement("canvas").getContext("2d");
  if (!measure) return image;
  setType(measure, words, scale);
  const band = Math.ceil(TITLE_TYPE.size * scale + 2 * inset);
  const canvas = window.document.createElement("canvas");
  canvas.width = Math.ceil(Math.max(image.width, measure.measureText(words.words).width + 2 * inset));
  canvas.height = image.height + band;

  const painter = canvas.getContext("2d");
  if (!painter) return image;
  if (ground) {
    painter.fillStyle = ground;
    painter.fillRect(0, 0, canvas.width, canvas.height);
  }
  painter.drawImage(image, 0, band);
  setType(painter, words, scale);
  painter.fillText(words.words, inset, band / 2);
  return canvas;
}

/** Turn a data URI into the bytes a download needs. */
export function dataUriToBlob(uri: string): Blob {
  const [header, encoded] = uri.split(",");
  const mimeType = header.match(/data:([^;]+)/)?.[1] ?? "image/png";
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mimeType });
}
