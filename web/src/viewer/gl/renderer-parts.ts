
import { Object3D, Scene, WebGLRenderer, type Camera, type DataTexture } from "three";

import type { Detail } from "./detail";

import { type CurvePass } from "./curve-pass";

import { type Band } from "./camera-math";
import { narrowness } from "../frame";
import type { Mat3 } from "../../types";
import type { Numbered } from "./number-pass";

/** What a view is read against when it travels between panes; see `gl/camera-math.ts`. */
export function bandOf(canvas: HTMLCanvasElement): Band {
  return { height: Math.max(1, canvas.getBoundingClientRect().height), narrowness: narrowness(canvas), shift: 0 };
}

/**
 * The scene, the camera and the one call that draws them.
 *
 * **The camera contract is public and is reproduced exactly rather than
 * redesigned.** `[mx, my, mz, distance, qx, qy, qz, qw]` is what
 * `viewer.getView()` has always returned and what `camera_angles`,
 * `camera_offset` and `camera_zoom` are converted into; people have written
 * those into scripts, `frame.ts` converts between them and typed numbers, the
 * orientation gizmo reads the quaternion directly, and `pivot.ts` does its
 * arithmetic on the vector itself. Changing the meaning of any of the eight
 * would silently re-aim every saved figure in existence, so the transform chain
 * below is the one 3Dmol used, written out:
 *
 * ```
 *   world -> subject (translate by mx, my, mz)
 *         -> orientation (rotate by q, then translate z by distance)
 *         -> camera, sitting at z = CAMERA_Z and looking at the origin, unless
 *            that is inside the drawn structure: then it stands back and
 *            narrows its view instead (`stance` in `gl/camera-math.ts`)
 * ```
 *
 * Two consequences that are easy to get wrong by building it any other way.
 * `distance` is negative -- it pulls the scene back from the camera rather than
 * pushing the camera away -- and the subject translation is applied *before*
 * the rotation, which is what makes the scene turn about the pivot the
 * translation names rather than about the world origin.
 *
 * **`CAMERA_Z` is 150 because it was 150.** It is the camera's fixed distance
 * from the rotation centre, and the fitted `distance` for a given structure is
 * derived from it, so a different value would rescale every stored zoom.
 */

export { CAMERA_Z, FIELD_OF_VIEW } from "./camera-math";

/** The eight numbers a camera is, as every caller of `getView` already knows. */
export type View = number[];

export interface Renderer {
  readonly canvas: HTMLCanvasElement;
  /**
   * What the last finished frame cost the card, in ms from submission, null before one finished; absent where the
   * backend cannot tell (WebGL), which then always draws its whole canvas.
   */
  readonly frameCost?: number | null;
  /** The share of its canvas's width and height the next frame is drawn at, upscaled to the canvas (`gl/governor.ts`); 1 for the whole. */
  drawShare?: number;
  /** Whether the last draw drew every row as it stands at rest: no detail plan left any out, and no density still
   *  marched in bands (`gpu/density.ts`). */
  readonly drawnWhole: boolean;
  /** Everything drawn hangs off this, so it moves with the subject. */
  readonly subject: Object3D;
  readonly scene: Scene;
  readonly camera: Camera;
  getView(): View;
  setView(view: View): void;
  /** Fit the camera again, for a lens laid over the picture that has changed (`viewer/lens.ts`). */
  refit(): void;
  /**
   * Measure the size rule's whole meshes against a picture `height` device pixels tall, as a tiled picture does, until
   * given null: for a picture another backend draws in tiles.
   */
  pictureHeight(height: number | null): void;
  /** Resolves once a picture would be drawn as every later one is: another backend's card has answered and holds the rows. */
  pictureReady?(): Promise<void>;
  /** Give back the target WebGL's own frames are multisampled in, where the canvas has one sample a pixel. */
  releaseSamples(): void;
  /**
   * Whether WebGL's context is opened by the first frame or picture WebGL has to draw, on a canvas of its own over `canvas`,
   * and given back by `closeContext`: for a viewer another backend draws, which then holds no WebGL context at all
   * (`spec/rendering/contexts.md`).
   */
  readonly onDemand: boolean;
  /** Give the context back, its canvas with it, where it is opened on demand; the next frame WebGL draws opens another. */
  closeContext(): void;
  /** What a quad costs on the card, for a viewer that holds no context to ask (`gl/budget.ts` `adapterPrice`). */
  priced(quad: number): void;
  /** The canvas the last draw left its picture on, to be read in the same task. */
  readonly pixels: HTMLCanvasElement;
  /** The size of the viewer's box, in CSS pixels. */
  size(): { width: number; height: number };
  /** The atom or piece drawn at a point of the box, in CSS pixels from its top left (`gl/number-pass.ts`); null over neither. */
  numberAt(x: number, y: number, lattice: { matrix: Mat3; inverse: Mat3 }): Promise<Numbered | null>;
  /** The density a pane draws at in the page's shared canvas, which its stills take; null for a viewer with a canvas of its own. */
  paneRatio(): number | null;
  /** The device pixels a frame on screen is drawn at: this viewer's canvas, or its rectangle of the page's. */
  drawing(): { width: number; height: number };
  /** Whether the camera is orthographic, which the imposters also need to know. */
  projection(kind: "perspective" | "orthographic"): void;
  /** The near and far walls of the drawn slab, either side of the rotation centre. */
  getSlab(): { near: number; far: number };
  setSlab(near: number, far: number): void;
  /**
   * How far the drawn surfaces reach towards the camera from the rotation centre, measured under the view about to
   * be drawn, or null: the camera stands no nearer than that (`spec/rendering/zoom.md`).
   */
  reach(front: number | null): void;
  /** How far the camera stands from the rotation centre, which the view's depth is unless that is inside the structure. */
  readonly standoff: number;
  /** Put the camera where the last fit stood it, for a projection asked between draws. */
  place(): void;
  /** Draw in the next animation frame: the page's, for a pane drawing into its page's canvas. Returns how to take it back. */
  frame(draw: () => void): () => void;
  /** `enlarged`: how many times the page's own box this one is, for a picture; what is sized in CSS pixels is drawn as many times larger. */
  resize(width: number, height: number, pixelRatio?: number, enlarged?: number): void;
  background(color: string, alpha?: number): void;
  /**
   * Draw the scene as it stands. A no-op while the GPU has taken the context.
   *
   * Within the frame budget unless `exact`, which draws every row at full
   * detail in this frame whatever it costs: the draw an export reads back.
   * `layOnly` lays the frame (camera, matrices, primitives chosen) and neither draws nor clears: for a backend that
   * draws the frame itself (`viewer/gpu/backend.ts`). `measuredExactly` (default `exact`) measures the coverage
   * range from the atoms; false reads a large scene's brick boxes, for a frame on screen (`gl/coverage.ts`).
   * `passing` is a frame that stands only until another backend's does: at the canvas's own samples a pixel.
   */
  draw(exact?: boolean, layOnly?: boolean, measuredExactly?: boolean, passing?: boolean): void;
  /**
   * Compile every program the scene as it stands draws with, and resolve once
   * all of them can be used without the draw waiting on the card. Where the
   * card compiles in parallel (`KHR_parallel_shader_compile`) this frees the
   * page while it does. Null where there is nothing to wait for: a card
   * without the extension, or a pane drawing into its page's context, which
   * compiles each program once for every pane.
   */
  compile(): Promise<void> | null;
  prepare(signal: AbortSignal): Promise<void>;
  /** Have this scene's detail planned before every frame. Returns the way to stop. */
  detail(detail: Detail): () => void;
  /**
   * Whether a hand is on the camera. While one is, a frame over budget spends
   * less than the budget, so the frame rate has room to spare for the hand;
   * the picture it gives up comes back when the hand rests.
   */
  hand(on: boolean): void;
  /**
   * Hold the budget at a number of quads, or give it back to what the frames
   * teach with null. For a check that has to see a large scene drawn within a
   * budget on a machine that could afford all of it.
   */
  pin(quads: number | null): void;
  /**
   * The picture as a canvas of its own, drawn exactly by `drawExact`. Copied
   * off this viewer's canvas after it, or, for a pane drawing into its page's
   * canvas, drawn by it straight into a target of its own and read back from
   * that: one draw either way. Pixels, not a PNG: a still is solved, cut and
   * captioned before it is encoded once.
   */
  snapshot(drawExact?: () => void): Promise<HTMLCanvasElement>;
  /** Draw a full-resolution view through bounded drawing buffers and join its pixels. */
  tiledPicture(across: number, down: number, tileSize: number, draw: () => void): Promise<HTMLCanvasElement>;
  /** What the page asks of a pane when it has cleared the pane's rectangle. */
  whenRedrawn(handler: () => void): void;
  /** Send rows of a position texture to the card alone (`gl/positions.ts` `RowSender`); false where none was sent. */
  sendSlice(texture: DataTexture, first: number, count: number): boolean;
  /** The pass that writes a played pose into one texture (`gl/curve-pass.ts`), for textures of `shape`; null where there is none. */
  curvePass(shape: readonly [number, number]): CurvePass | null;
  /** Whether the GPU has taken this canvas's context away. */
  readonly lost: boolean;
  /** Run this when a taken context comes back. Returns the way to stop. */
  whenRestored(handler: () => void): () => void;
  dispose(): void;
}

/**
 * How deep the drawn slab is by default, either side of the rotation centre.
 *
 * Wide enough that nothing in a normal structure is clipped by it, because the
 * slab is a depth-cue instrument here and not a way of cutting the scene up:
 * `viewer/fog.ts` reads these walls to place the fog band and nothing else
 * moves them. A structure larger than this asks for them to be widened rather
 * than for the scene to be cut.
 */
export const SLAB = 999;

/** The share of the budget a frame spends while a hand is on the camera; a scene under the floor is drawn whole regardless. */
export const HAND = 0.7;

export function copyOf(source: HTMLCanvasElement): HTMLCanvasElement {
  const copy = window.document.createElement("canvas");
  copy.width = source.width;
  copy.height = source.height;
  copy.getContext("2d")!.drawImage(source, 0, 0);
  return copy;
}

/** The renderer that draws on `canvas`, a viewer's own. */
export const canvasRenderer = (canvas: HTMLCanvasElement, antialias: boolean): WebGLRenderer => new WebGLRenderer({
  canvas,
  antialias,
  // Not kept: a kept buffer is copied out on every frame the page shows,
  // one full canvas per pane, where an unkept one is swapped. A capture
  // draws and reads back in one task instead; see `Viewer.pngURI`.
  preserveDrawingBuffer: false,
  alpha: true,
  // A stencil buffer, which three does not ask for by default. It is what
  // lets a guest be traced by the outline of the *molecule* rather than of
  // each of its atoms: the guest marks every pixel it covers, and its edge is
  // then drawn everywhere just outside that mark. Nothing else in the scene
  // uses it, and a buffer nobody writes to costs a frame nothing.
  stencil: true,
});
