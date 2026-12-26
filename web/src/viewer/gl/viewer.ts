import { mark } from "../../lib/timeline";
import { finestFieldPicture, fieldDetails, type FieldDetail } from "../field-detail";
import { yieldPage } from "../../lib/yield-page";
import { Object3D, Vector3, type Camera, type OrthographicCamera } from "three";
import type { Runtime } from "../../state/runtime";
import type { Detail } from "./detail";
import { exactUnder, type RowSender } from "./positions";
import { timed } from "../../lib/present-profile";
import { recordWork } from "../../lib/probe";
import { drawingRatio } from "./density";
import { governorFor } from "./governor";
import { CAMERA_Z, FIELD_OF_VIEW, rendererFor, type Renderer, type View } from "./renderer";
import { pageCanvas } from "./shared";
import { lensOf, setLensOf, type Lens } from "../lens";
import { pointsRefusalOf, wantsWebGpu, webGlMultisampled, withWebGpu } from "../gpu/backend";
import { browserGpu } from "../gpu/backend-choice";

/**
 * The viewer the rest of the app talks to, and the only thing that draws.
 *
 * Everything outside `gl/` speaks this interface: `camera.ts`, `pivot.ts`,
 * `pick.ts`, `controls.ts`, `frame.ts`, `screenshot.ts` and the orientation
 * triad all read a view, write a view, and ask for a frame. The whole of what
 * changed when the renderer changed is which object implements it.
 *
 * **The eight-number camera is the contract and is reproduced exactly.**
 * `[mx, my, mz, distance, qx, qy, qz, qw]` is what `getView` has always
 * returned and what `camera_angles`, `camera_offset` and `camera_zoom` are
 * converted into; people have written those into scripts and saved figures
 * from them. `gl/renderer.ts` sets out the transform chain and why `distance`
 * is negative.
 *
 * **One draw, with everything solved inside it.** The fog band, the badges'
 * stand-off and their haze, the contour's width and every sprite's size all
 * depend on the camera the frame is about to be drawn with — so they are
 * solved in `draw` rather than in a callback that fires after one. Hanging
 * them off the draw is what keeps a badge from standing on the wrong side of
 * its marker for a frame after every rotation, which is what a post-draw
 * callback bought the renderer this replaces.
 */

export interface Viewer {
  /** The prepared field level selected in this pane's last draw, with retained bytes per level. */
  fieldDetails(): FieldDetail[];
  /** Where the camera sits; every fitted distance is measured against it. */
  readonly CAMERA_Z: number;
  /**
   * The field of view the view's depth is read with, whether the projection is parallel, and how far from the
   * rotation centre the camera stands, for the pickers.
   */
  readonly camera: { fov: number; ortho: boolean; standoff: number };
  /** Everything drawn hangs off this, so it moves with the subject. */
  readonly subject: Object3D;
  readonly host: HTMLElement;
  getCanvas(): HTMLCanvasElement;
  /** The canvas the last draw left its picture on, to be read in the same task; `getCanvas` is what the viewer is laid out and pointed at by. */
  readonly pixels: HTMLCanvasElement;
  getView(): View;
  setView(view: View): void;
  /** The move laid over the picture in its own plane (`viewer/lens.ts`), which leaves the view alone. */
  lens(): Lens;
  /** Lay a move over the picture and draw it; the view, and every number measured from it, stay as they are. */
  setLens(lens: Lens): void;
  /**
   * Stand on `view` without drawing it: a notebook split's page has already
   * placed this pane's copy on it and draws it (`shell/pane.ts`). Everything
   * that reads the view here hears of it as it would from a draw.
   */
  stand(view: View): void;
  /** Turn the scene by `degrees` about one named cartesian axis. */
  rotate(degrees: number, axis: string): void;
  getSlab(): { near: number; far: number };
  /** How far the drawn surfaces reach towards the camera from the rotation centre; see `Renderer.reach`. */
  reach(front: number | null): void;
  setProjection(kind: string): void;
  setBackgroundColor(color: string, alpha?: number): void;
  /** Take the canvas's size from its container again. */
  /** Match the drawing buffer to the host; `ratio` in place of the one live drawing uses. */
  resize(ratio?: number): void;
  /** How many times the page's own box the host is made for a picture (`screenshot.ts`), read by `resize`; 1 on screen. */
  enlarged: number;
  /**
   * The canvas drawn afresh and copied in the same task: the drawing buffer is
   * not kept past the frame it was shown in. A pane drawn by its page is read
   * by the page, so the answer is a promise.
   */
  picture(): Promise<HTMLCanvasElement>;
  tiledPicture(across: number, down: number, tileSize: number): Promise<HTMLCanvasElement>;
  /** Resolves once a picture would be drawn as every later one is; waited for before a host is enlarged for one. */
  pictureReady(): Promise<void>;
  /** The density a pane draws at in the page's shared canvas; null for a viewer with a canvas of its own. */
  paneRatio(): number | null;
  /** `picture` as a PNG data URI. */
  pngURI(): Promise<string>;
  /**
   * Work to be done inside every draw, before the frame is rasterised.
   *
   * The hook is handed the view the frame will be drawn with. Returns the way
   * to take it off again.
   */
  /** `hook` runs before every draw with the view and whether the draw is exact (a picture, an export, a check). */
  beforeDraw(hook: (view: View, exact: boolean) => void): () => void;
  /**
   * Draw the scene as it stands, now: within the frame budget, or with
   * `exact`, every atom at full detail whatever it costs.
   */
  draw(exact?: boolean): void;
  /** Whether the last draw drew every row as it stands at rest: no detail plan left any out, and no density still marched in bands. */
  readonly drawnWhole: boolean;
  /** Send rows of a position texture to the card alone (`gl/positions.ts` `RowSender`). */
  sendSlice: RowSender;
  /** The pass that writes a played pose into one texture (`gl/curve-pass.ts`); null where there is none. */
  curvePass: Renderer["curvePass"];
  /**
   * Compile the scene's programs before its first picture, and draw once they
   * are ready. A draw asked for meanwhile waits for them, so a card compiling
   * in parallel leaves the page free rather than holding the first draw's
   * task until it is done; an exact draw never waits.
   */
  compileThenDraw(asynchronous?: boolean): void;
  /** Resolves once no draw is waiting on a compile. */
  compiled(): Promise<void>;
  /** Have a scene's detail planned before every frame; see `gl/detail.ts`. Returns the way to stop. */
  detail(detail: Detail): () => void;
  /** The atom or piece drawn at a point of the canvas, in CSS pixels from its top left; null over neither. See `viewer/hit.ts`. */
  numberAt: Renderer["numberAt"];
  /** Why this viewer cannot draw a points scene (`viewer/points/`), or null where it can. */
  readonly pointsRefusal: string | null;
  /** Whether a hand is on the camera, which is when the frame rate matters most. */
  hand(on: boolean): void;
  /** Hold the frame budget at a number of quads, or release it with null; see `Renderer.pin`. */
  pinBudget(quads: number | null): void;
  /** Whether a moving draw may be made at the governor's lower density (`adaptiveResolution`); off, every draw is whole. */
  adaptiveResolution: boolean;
  /**
   * Ask for a frame on the next tick, whoever else has already asked.
   *
   * Every camera move goes through this rather than drawing for itself, which
   * is what lets a drag that changes the view three times inside one animation
   * frame cost one picture. `setView` calls it, so a caller that moves the
   * camera never has to remember to ask.
   */
  invalidate(): void;
  /**
   * Run something with the redrawing suppressed, and draw once at the end.
   *
   * A rebuild sets the view several times on its way to the framing it wants —
   * fit, then centre beside the panel, then whatever the scene was left at —
   * and each of those is a picture nobody sees.
   */
  silently<T>(work: () => T): T;
  /**
   * Hear each view as it is written, before a frame is drawn from it. A view
   * written inside `silently` is heard once, as it stands at the end. Returns
   * the way to stop.
   *
   * What a linked pane follows: told here, in the event that moved the camera,
   * the other panes take the view before this animation frame draws any of
   * them, so every pane draws it once and in the same paint.
   */
  whenViewSet(listener: (view: View) => void): () => void;
  /** Raised after a draw the view changed in; the axes triad follows it. */
  setViewChangeCallback(callback: (view: View) => void): void;
  viewChangeCallback: ((view: View) => void) | null;
  /** How much world one pixel covers at the scene's own rotation centre. */
  perPixel(): number;
  /**
   * Where a world point lands on the canvas, in CSS pixels from its top left.
   *
   * The one thing a driver measuring the scene from outside cannot work out for
   * itself, and the reason it is here rather than in a script: a script that
   * recomputed the projection would be checking its own arithmetic against
   * itself rather than against what was drawn.
   */
  project(point: readonly [number, number, number]): { x: number; y: number };
  /** The three.js camera, for the badges that have to be sized against it. */
  readonly three: Camera;
  /** The canvas's height in CSS pixels of the page, which a badge's type size is measured in: the page's own while the host is enlarged for a picture. */
  height(): number;
  /**
   * Run this when a context the GPU took away comes back.
   *
   * What comes back is a canvas that can draw again and holds nothing: every
   * buffer, texture and program has to be uploaded a second time. three does
   * that for whatever is still hanging off the scene, so the handler is here to
   * rebuild the scene itself rather than to re-upload it. Returns the way to
   * stop listening.
   */
  whenRestored(handler: () => void): () => void;
  /** Whether the context is away: taken by the GPU, or given back while out of sight. */
  readonly lost: boolean;
  dispose(): void;
}

export function viewerFor(host: HTMLElement, pane?: Runtime, options?: { antialias?: boolean }): Viewer {
  // WebGPU draws every viewer where it can, a pane of a page included; WebGL lays the frame and is the fallback.
  const onPage = Boolean(pane && pageCanvas(pane));
  const throughWebGpu = wantsWebGpu();
  // A pane on its page's canvas uploads again when that context comes back, without building its scene again.
  // A viewer WebGPU draws opens no WebGL context until WebGL has something to draw (`spec/rendering/contexts.md`).
  const own = rendererFor(host, pane, { ...options, plainCanvas: !webGlMultisampled(onPage), keepRows: throughWebGpu || onPage, onDemand: throughWebGpu && !onPage && Boolean(browserGpu()) });
  // Under `auto` a lone viewer asks for a WebGPU device only once it holds a points scene.
  const pointsRefusal = pointsRefusalOf(onPage);
  const renderer: Renderer = throughWebGpu || pointsRefusal === null ? withWebGpu(own, host, { lazy: !throughWebGpu, antialias: options?.antialias }) : own;
  const hooks = new Set<(view: View, exact: boolean) => void>();
  const written = new Set<(view: View) => void>();
  const tell = () => {
    if (quiet || !written.size) return;
    const view = renderer.getView();
    for (const listener of written) listener(view);
  };
  let ortho = false;
  let last = "";
  let changed: ((view: View) => void) | null = null;
  let pending: (() => void) | null = null;
  let quiet = 0;
  // The frame-cost governor (gl/governor.ts), and the timer that draws at full density once the view rests.
  const governor = governorFor();
  let resting: ReturnType<typeof setTimeout> | undefined;
  let compiling: Promise<void> | null = null;
  const opening = new AbortController();
  let owed = false;
  /**
   * The canvas's size in CSS pixels, as `resize` last laid it out. Asked on
   * every draw, and reading it off the element is a forced layout whenever
   * anything on the page has changed since the last one, which during playback
   * is every frame.
   */
  let laid: { width: number; height: number } | null = null;
  const box = () =>
    laid ?? {
      width: renderer.canvas.clientWidth || renderer.canvas.width || 1,
      height: renderer.canvas.clientHeight || renderer.canvas.height || 1,
    };

  const viewer: Viewer = {
    CAMERA_Z,
    camera: {
      fov: FIELD_OF_VIEW,
      get ortho() {
        return ortho;
      },
      get standoff() {
        return renderer.standoff;
      },
    },
    subject: renderer.subject,
    fieldDetails: () => fieldDetails(renderer.subject),
    host,
    three: renderer.camera,

    getCanvas: () => renderer.canvas,
    get pixels() {
      return renderer.pixels;
    },
    lens: () => lensOf(renderer.canvas),
    setLens(lens): void {
      setLensOf(renderer.canvas, lens);
      renderer.refit();
      this.invalidate();
    },
    sendSlice: (texture, first, count) => renderer.sendSlice(texture, first, count),
    curvePass: (shape) => renderer.curvePass(shape),
    getView: () => renderer.getView(),
    setView(view): void {
      renderer.setView(view);
      tell();
      this.invalidate();
    },
    stand(view): void {
      renderer.setView(view);
      tell();
      const standing = renderer.getView();
      const written = standing.join(",");
      if (written !== last) {
        last = written;
        changed?.(standing);
      }
    },
    getSlab: () => renderer.getSlab(),
    reach: (front) => renderer.reach(front),
    // A picture is drawn from the exact frame, never from one decoded from its packing (`gl/packed-positions.ts`).
    picture(): Promise<HTMLCanvasElement> {
      exactUnder(renderer.subject);
      // Drawn once: a pane of the page's canvas draws this exact frame straight into the picture's target.
      return finestFieldPicture(renderer.camera, () => renderer.snapshot(() => this.draw(true)), renderer.subject);
    },
    paneRatio(): number | null {
      return renderer.paneRatio();
    },

    tiledPicture(across, down, tileSize): Promise<HTMLCanvasElement> {
      exactUnder(renderer.subject);
      return finestFieldPicture(renderer.camera, () => renderer.tiledPicture(across, down, tileSize, () => this.draw(true)), renderer.subject);
    },
    pictureReady: () => renderer.pictureReady?.() ?? Promise.resolve(),
    async pngURI(): Promise<string> {
      return (await this.picture()).toDataURL("image/png");
    },

    rotate(degrees, axis): void {
      const view = renderer.getView();
      const half = (degrees * Math.PI) / 360;
      const sin = Math.sin(half);
      const spin: [number, number, number, number] = [
        axis === "x" ? sin : 0,
        axis === "y" ? sin : 0,
        axis === "z" ? sin : 0,
        Math.cos(half),
      ];
      // Applied on the left, so the turn is about the camera's own axes rather
      // than the scene's -- which is what an `x` in a preset means to whoever
      // wrote it, and what the isometric preset is two of.
      this.setView([
        view[0],
        view[1],
        view[2],
        view[3],
        ...multiply(spin, [view[4], view[5], view[6], view[7]]),
      ]);
    },

    setProjection(kind): void {
      ortho = kind === "orthographic";
      renderer.projection(ortho ? "orthographic" : "perspective");
      this.invalidate();
    },

    setBackgroundColor(color, alpha = 1): void {
      renderer.background(color, alpha);
    },

    resize(ratio?: number): void {
      const width = host.clientWidth || 1;
      const height = host.clientHeight || 1;
      renderer.resize(width, height, ratio ?? drawingRatio(width, height), viewer.enlarged);
      laid = { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
      this.invalidate();
    },

    beforeDraw(hook): () => void {
      hooks.add(hook);
      return () => hooks.delete(hook);
    },

    invalidate(): void {
      if (pending || quiet) return;
      pending = renderer.frame(() => {
        pending = null;
        viewer.draw();
      });
    },

    silently<T>(work: () => T): T {
      quiet += 1;
      try {
        return work();
      } finally {
        quiet -= 1;
        if (!quiet) {
          tell();
          this.invalidate();
        }
      }
    },

    compileThenDraw(asynchronous = false): void {
      const asked = asynchronous ? Promise.resolve().then(async () => {
        await yieldPage(opening.signal);
        const began = performance.now();
        for (const hook of hooks) hook(renderer.getView(), true);
        await renderer.prepare(opening.signal);
        performance.measure("cavitas.open.prepare", { start: began, end: performance.now() });
        opening.signal.throwIfAborted();
        const compiling = performance.now();
        await renderer.compile();
        performance.measure("cavitas.open.compile", { start: compiling, end: performance.now() });
        await yieldPage(opening.signal);
      }) : renderer.compile();
      if (!asked) return;
      compiling = asked;
      owed = true;
      void asked.then(() => {
        if (compiling !== asked) return;
        compiling = null;
        if (owed) viewer.draw();
      }).catch((error) => { if (!opening.signal.aborted) console.error("cavitas: scene preparation failed", error); });
    },

    compiled: () => compiling?.catch(error => { if (!opening.signal.aborted) throw error; }) ?? Promise.resolve(),

    get drawnWhole() {
      return renderer.drawnWhole;
    },
    draw(exact = false): void {
      if (compiling && !exact) {
        owed = true;
        return;
      }
      owed = false;
      if (pending) {
        pending();
        pending = null;
      }
      // An exact draw (a picture, an export, a check) is always at full density; a moving one at the governor's, where
      // the backend measures what a frame costs the card and can draw at a share of its canvas (WebGPU).
      if (renderer.frameCost !== undefined && renderer.paneRatio() === null) {
        const cost = renderer.frameCost;
        if (exact) governor.rest();
        renderer.drawShare = exact || cost === null || !viewer.adaptiveResolution ? 1 : governor.moving(performance.now(), cost);
        recordWork(`share ${renderer.drawShare}`, 1);
        clearTimeout(resting);
        if (renderer.drawShare < 1) resting = setTimeout(() => { governor.rest(); viewer.draw(); }, governor.restAfter(cost ?? 0));
      }
      const view = renderer.getView();
      timed("hooks", () => { for (const hook of hooks) hook(view, exact); });
      // A packed frame is drawn exact where a device pixel at the rotation centre is finer than its error.
      exactUnder(renderer.subject, viewer.perPixel() / (window.devicePixelRatio || 1));
      timed("draw", () => renderer.draw(exact));
      mark("draw");
      const written = view.join(",");
      if (written !== last) {
        last = written;
        changed?.(view);
      }
    },

    detail: (detail) => renderer.detail(detail),
    numberAt(x, y, lattice) {
      // A frame asked for and not yet drawn is the one the answer has to be about.
      if (pending) viewer.draw();
      return renderer.numberAt(x, y, lattice);
    },
    pointsRefusal,
    hand: (on) => renderer.hand(on),
    pinBudget: (quads) => renderer.pin(quads),
    adaptiveResolution: false,
    enlarged: 1,

    whenViewSet(listener): () => void {
      written.add(listener);
      return () => written.delete(listener);
    },

    setViewChangeCallback(callback): void {
      changed = callback;
    },

    get viewChangeCallback() {
      return changed;
    },

    set viewChangeCallback(callback: ((view: View) => void) | null) {
      changed = callback;
    },

    project(point): { x: number; y: number } {
      const world = new Vector3(point[0], point[1], point[2]);
      // Through the same two groups the scene hangs off, then the camera's own
      // projection. The whole chain is forced rather than trusted: `setView`
      // writes the two groups in the order the contract reads, not the order
      // three walks them, so the subject's world matrix can still be one
      // rotation behind until the next draw refreshes it.
      renderer.scene.updateMatrixWorld(true);
      world.applyMatrix4(renderer.subject.matrixWorld);
      renderer.place();
      world.project(renderer.camera);
      const { width, height } = box();
      return { x: ((world.x + 1) / 2) * width, y: ((1 - world.y) / 2) * height };
    },

    perPixel(): number {
      const { height } = box();
      if (ortho) {
        const camera = renderer.camera as OrthographicCamera;
        return (camera.top - camera.bottom) / height;
      }
      const depth = Math.max(1, CAMERA_Z - renderer.getView()[3]);
      return (2 * Math.tan((FIELD_OF_VIEW * Math.PI) / 360) * depth) / height;
    },

    height(): number {
      return box().height / viewer.enlarged;
    },

    whenRestored: (handler) => renderer.whenRestored(handler),

    get lost() {
      return renderer.lost;
    },

    dispose(): void {
      clearTimeout(resting);
      opening.abort(new DOMException("The scene was closed", "AbortError"));
      pending?.();
      pending = null;
      compiling = null;
      hooks.clear();
      written.clear();
      changed = null;
      renderer.dispose();
    },
  };

  // A pane drawing into its page's canvas is asked to draw again when the page
  // has cleared its rectangle -- a pane moved, the page resized.
  renderer.whenRedrawn(() => viewer.invalidate());

  // `three` is read afresh because switching projection swaps the camera object.
  Object.defineProperty(viewer, "three", {
    get: () => renderer.camera,
  });
  return viewer;
}

/** Two rotations, composed. `first` is applied after `second`, as matrices go. */
function multiply(
  first: readonly [number, number, number, number],
  second: readonly [number, number, number, number],
): [number, number, number, number] {
  const [ax, ay, az, aw] = first;
  const [bx, by, bz, bw] = second;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}


export type { View };
export { CAMERA_Z, FIELD_OF_VIEW };
