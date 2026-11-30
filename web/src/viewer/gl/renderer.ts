import { rootOf } from "../../state/runtime";
import { Object3D, OrthographicCamera, PerspectiveCamera, Scene, WebGLRenderer, type Camera } from "three";
import { budgetFor, FLOOR, quadPrice, SOFTWARE_QUAD } from "./budget";
import { choose, standInPixels } from "./primitives";
import { leastPixels, showCoverage } from "./coverage";
import type { Detail } from "./detail";
import { refinerFor, type Refiner } from "./refine";
import { pageCanvas, type PaneSource } from "./shared";
import { rowSender, rowsOnThePage } from "./rows-upload";
import { compilePrograms, prepareOpening } from "./opening";
import { sliceSender } from "./slice-upload";
import { floatsBeforeUpload } from "./packed-textures";
import { gpuTimer } from "./gpu-timer";
import { CURVE_PASS, curvePassFor, type CurvePass } from "./curve-pass";
import { addPhase, timed } from "../../lib/present-profile";
import { probe } from "../../lib/probe";
import { sizeWithinBuffer } from "./density";
import { holdWhileSeen, keepRestorable } from "./visibility";
import { fit as fitCamera, place as placeCamera, runOnUp, stance, FIELD_OF_VIEW, type Stance } from "./camera-math";

import { bandOf, View, Renderer, SLAB, HAND, copyOf } from "./renderer-parts";
export type { Renderer, View } from "./renderer-parts";
export { CAMERA_Z, FIELD_OF_VIEW } from "./camera-math";

/**
 * `antialias: false` draws with no multisampling: a picture taken at four or
 * five device pixels per CSS pixel is drawn in half the time, and only the
 * edges of atoms and sticks differ, by a fraction of a CSS pixel. Read once,
 * when the context is made. A pane of a split draws into its page's context,
 * which keeps it.
 */
/**
 * `keepRows` keeps each group's rows on the page after they are uploaded, for a renderer another backend draws
 * through (`viewer/gpu/backend.ts`), which mirrors them from there.
 */
export function rendererFor(
  host: HTMLElement, key?: object, { antialias = true, keepRows = false }: { antialias?: boolean; keepRows?: boolean } = {},
): Renderer {
  const scene = new Scene();

  // Two groups, in the order the contract above sets out. `subject` carries the
  // translation and `orientation` the rotation and the pull-back, so a rotation
  // turns the already-translated scene -- which is what makes the pivot the
  // pivot.
  const orientation = new Object3D();
  const subject = new Object3D();
  orientation.add(subject);
  scene.add(orientation);

  const perspective = new PerspectiveCamera(FIELD_OF_VIEW, 1, 1, 800);
  const orthographic = new OrthographicCamera(-1, 1, 1, -1, 1, 800);
  let camera: Camera = perspective;

  // A pane of a split page drawing into its page's one context, or a viewer
  // with a context of its own; see `gl/shared.ts`.
  let redraw: (() => void) | null = null;
  const source: PaneSource = { redraw: () => redraw?.(),
    present(buffer, rect, ratio) {
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
      canvas.getContext("2d")!.drawImage(buffer, rect.x * ratio, rect.y * ratio, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      canvas.dispatchEvent(new Event("cavitas-presented", { bubbles: true }));
    }, scene, camera: () => camera, details: () => details, subject, orientation };
  const shared = key ? pageCanvas(key) : null;
  const pane = shared && key ? shared.attach(key, source) : null;
  const webgl = pane
    ? null
    : new WebGLRenderer({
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
  // A pane's own canvas draws nothing: it is what the pane is laid out and
  // pointed at by, and its page's canvas behind it shows through.
  const canvas = webgl ? webgl.domElement : window.document.createElement("canvas");
  if (pane) rootOf(host).dataset.sharedCanvas = "";
  const ground = { color: "#ffffff", alpha: 1 };
  webgl?.setClearColor(0xffffff, 1);
  // A canvas is inline by default, so the line box under it would leave a few
  // pixels of container showing below the scene and a resize observer chasing
  // its own tail as the two sizes disagreed.
  canvas.style.display = "block";
  host.appendChild(canvas);

  let width = 1;
  let height = 1;
  let near = -SLAB;
  let far = SLAB;
  let front: number | null = null;
  let stood: Stance = stance(0);

  /**
   * What happens when the GPU takes the context away, which it does unasked.
   *
   * A browser keeps a fixed number of live WebGL contexts -- sixteen per
   * renderer process in Chromium, thirty-two across all of Firefox -- and drops
   * the oldest when the next one is asked for. A notebook is one viewer per
   * cell, so that ceiling is a number of cells and not a hypothetical. What it
   * looks like when it happens is nothing at all: the canvas keeps its last
   * picture or goes blank, `render` returns without drawing, and no error is
   * raised anywhere.
   *
   * three attaches its own listeners and does the half it can do by itself --
   * it stops rendering while the context is gone and rebuilds its GL state when
   * it returns, so everything on the GPU is uploaded again on the next frame.
   * These two are the half it cannot: a flag, so nothing downstream spends a
   * frame's work drawing into a dead context, and a way to tell whoever built
   * the scene that it is worth building again. Without the second, a viewer
   * whose context came back sits at whatever it was last drawn as until the
   * document changes -- which, in a notebook cell nobody is re-running, is
   * never.
   */
  const restored = new Set<() => void>();
  let lost = false;

  /** The scenes whose rows are chosen per frame, the budget they share, and the rest draw. */
  const details = new Set<Detail>();
  const ownPrice = webgl ? quadPrice(webgl.getContext()) : 0;
  const price = (): number => (pane ? pane.price() : ownPrice);
  const budget = budgetFor(ownPrice);
  let handOn = false;
  let pinned: number | null = null;
  const quads = (): number => pinned ?? (pane ? pane.budget() : budget.quads) * (handOn ? HAND : 1);
  // A pinned budget stands for a machine of that size, floor and all.
  const floor = (): number => (pinned !== null ? FLOOR : pane ? pane.floor() : budget.floor);
  // A pane's page refines it, in the page's own frames; see `gl/shared.ts`.
  const refiner: Refiner = pane
    ? { schedule: () => pane.refine(quads()), cancel: () => pane.cancelRefine(), dispose() {} }
    : refinerFor(webgl!, scene, () => camera, () => details, quads, {
        size: () => drawing(),
        present: (copied, onto) => webgl!.render(copied, onto),
      });

  /** The pixels this viewer draws into: its own canvas's, or its rectangle of the page's. */
  function drawing(): { width: number; height: number } {
    if (webgl) return { width: webgl.domElement.width, height: webgl.domElement.height };
    const ratio = pane!.ratio();
    return { width: Math.round(width * ratio), height: Math.round(height * ratio) };
  }

  if (webgl) keepRestorable(webgl);
  webgl?.domElement.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    lost = true;
    holding?.lost();
  });
  webgl?.domElement.addEventListener("webglcontextrestored", () => {
    lost = false;
    for (const handler of restored) handler();
    holding?.restored();
  });

  // Out of sight, the context goes back to the browser and the picture stays
  // behind as the canvas's own background, until the context is back and has
  // drawn again; see `gl/visibility.ts`. A pane of a page's canvas holds none.
  let standIn = false;
  const holding = !webgl
    ? null
    : holdWhileSeen(canvas, {
        release() {
          if (lost) return;
          if (drawnOnce && !standIn) {
            self.draw();
            canvas.style.background = `url(${webgl.domElement.toDataURL("image/png")}) center / 100% 100%`;
            standIn = true;
          }
          webgl.forceContextLoss();
        },
        reclaim() {
          webgl.forceContextRestore();
        },
      });
  let drawnOnce = false;
  const sendRows = rowSender((rows) => {
    if (!lost) (webgl ?? shared!.renderer).initTexture(rows);
  });
  const sendSlice = sliceSender(() => (lost ? null : webgl ?? shared!.renderer));
  let curve: { shape: readonly [number, number]; pass: CurvePass | null } | null = null;
  /** The card's time for a render and its coverage pass, where a probe asks and the browser can say (`gpu-timer.ts`). */
  const timer = probe && webgl ? gpuTimer(webgl.getContext() as WebGL2RenderingContext) : null;

  function place(): void {
    placeCamera(camera as PerspectiveCamera | OrthographicCamera, stood);
  }

  function fit(): void {
    const shape = { width, height, near, far, front };
    stood = fitCamera(camera as PerspectiveCamera | OrthographicCamera, orientation.position.z, shape);
    if (!pane?.posed) return;
    const { position, quaternion } = orientation;
    const view = [subject.position.x, subject.position.y, subject.position.z, position.z, quaternion.x, quaternion.y, quaternion.z, quaternion.w];
    const orthographicNow = camera === orthographic;
    pane.posed(() => ({ view, shape, orthographic: orthographicNow, band: bandOf(canvas) }));
  }

  resizeTo(host.clientWidth || 1, host.clientHeight || 1);

  function resizeTo(nextWidth: number, nextHeight: number, pixelRatio?: number): void {
    width = Math.max(1, Math.round(nextWidth));
    height = Math.max(1, Math.round(nextHeight));
    if (pane) {
      // The page sets its canvas's size and density; a pane only says how big
      // its own box is, for the camera and for whoever lays out against it.
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.width = width;
      canvas.height = height;
      fit();
      return;
    }
    if (!webgl) return;
    if (pixelRatio !== undefined) webgl.setPixelRatio(pixelRatio);
    // The style is written as well as the buffer. Without it the canvas is laid
    // out at its buffer size, which on a retina display is twice the box it was
    // given: the scene is then drawn correctly into a canvas twice the width of
    // its container and the container shows the top-left quarter of it.
    sizeWithinBuffer(webgl, width, height);
    fit();
  }

  let drawnWhole = true;
  let tiledHeight: number | null = null;
  const self: Renderer = {
    canvas,
    subject,
    scene,
    get drawnWhole() {
      return drawnWhole;
    },
    get camera() {
      return camera;
    },

    getView(): View {
      return [
        subject.position.x,
        subject.position.y,
        subject.position.z,
        orientation.position.z,
        orientation.quaternion.x,
        orientation.quaternion.y,
        orientation.quaternion.z,
        orientation.quaternion.w,
      ];
    },

    setView(view: View): void {
      subject.position.set(view[0], view[1], view[2]);
      orientation.position.z = view[3];
      orientation.quaternion.set(view[4], view[5], view[6], view[7]);
      subject.updateMatrixWorld();
      orientation.updateMatrixWorld();
      fit();
    },

    projection(kind): void {
      // The imposters solve their own ray, and a parallel camera casts a
      // different one from a pinhole -- but `isOrthographic` is one of the
      // uniforms three sets on every `ShaderMaterial` itself, from the camera
      // it is drawing with, so there is nothing here to keep in step.
      camera = kind === "orthographic" ? orthographic : perspective;
      fit();
    },

    getSlab: () => ({ near, far }),

    reach(next: number | null): void {
      if (next === front) return;
      front = next;
      fit();
    },

    get standoff() {
      return stood.depth;
    },

    place,

    setSlab(nextNear: number, nextFar: number): void {
      near = nextNear;
      far = nextFar;
      fit();
    },

    resize: resizeTo,

    background(color: string, alpha = 1): void {
      ground.color = color;
      ground.alpha = alpha;
      webgl?.setClearColor(color, alpha);
    },

    compile(): Promise<void> | null {
      return lost ? null : compilePrograms(webgl ?? shared!.renderer, scene, camera);
    },

    prepare(signal): Promise<void> {
      place();
      return prepareOpening(webgl ?? shared!.renderer, scene, subject, details,
        { camera, height: drawing().height, budget: quads(), floor: floor(), price: pinned === null ? price() : undefined }, signal);
    },

    draw(exact = false, layOnly = false, measuredExactly = exact): void {
      if (lost) return;
      const began = performance.now();
      drawnOnce = true;
      if (standIn) {
        standIn = false;
        canvas.style.background = "";
      }
      refiner.cancel();
      place();
      // A pane of the top row draws on up under the page's glass (`spec/desktop/workspace.md`): the same camera with
      // its projection run on past the box's top for this draw alone, so picking, framing, the linked camera and a
      // captured picture keep the pane's own box.
      const above = pane && tiledHeight === null ? pane.above() : 0;
      const putBack = above ? runOnUp(camera, height, above) : null;
      const tall = above ? Math.round((height + above) * pane!.ratio()) : null;
      try {
        // Only where WebGL will upload them: while WebGPU draws (`layOnly`) a packed frame stays packed on the page and is
        // decoded on the card, its floats written when something on the page reads them (`gl/packed-textures.ts`).
        if (subject.visible && !layOnly) floatsBeforeUpload(subject);
        // One copy of a group's rows: the card's, once they are on it. A lost context builds the scene again.
        const unsent = keepRows ? [] : rowsOnThePage(subject);
        const orthographicPixels = camera === orthographic ? (orthographic.projectionMatrix.elements[5] * (tiledHeight ?? tall ?? drawing().height)) / 2 : 0;
        const covered = showCoverage(scene, timed("depth", () => leastPixels(camera, subject, details, tiledHeight ?? tall ?? drawing().height, measuredExactly)));
        choose(scene, standInPixels(orthographicPixels, price() >= SOFTWARE_QUAD), covered);
        // The page's time before the render is the frame's planning (`plan`), the render's own is its submission.
        const render = (): void => {
          const rendering = performance.now();
          addPhase("plan", rendering - began);
          if (layOnly) { scene.updateMatrixWorld(); if (camera.parent === null) camera.updateMatrixWorld(); } else if (webgl && timer) timer.render(scene, () => webgl.render(scene, camera));
          else if (webgl) webgl.render(scene, camera);
          else pane!.render(scene, camera, ground, above);
          addPhase("render", performance.now() - rendering);
          sendRows(unsent);
        };
        if (!details.size) {
          render();
          return;
        }
        scene.updateMatrixWorld();
        const rows = tall ?? drawing().height;
        let full = true;
        let cost = 0;
        let whole = 0;
        for (const detail of details) {
          if (exact) {
            detail.full();
            continue;
          }
          const plan = timed("detail", () => detail.plan({ camera, height: rows, budget: quads(), floor: floor(), price: pinned === null ? price() : undefined }));
          full &&= plan.full;
          cost += plan.cost;
          whole += plan.whole;
        }
        drawnWhole = full;
        render();
        if (exact) return;
        if (pane) pane.drew(cost, whole);
        else budget.drew(performance.now(), cost, whole);
        if (!full) refiner.schedule();
      } finally {
        putBack?.();
      }
    },

    paneRatio: () => (webgl ? null : pane!.ratio()),

    pictureHeight(height) {
      tiledHeight = height;
    },

    snapshot(drawExact?: () => void): Promise<HTMLCanvasElement> {
      // Read now, in the task the exact draw was made in: the buffer is not
      // kept past it.
      if (webgl) {
        drawExact?.();
        return Promise.resolve(copyOf(webgl.domElement));
      }
      return pane!.snapshot(ground, drawExact);
    },

    async tiledPicture(across, down, tileSize, draw): Promise<HTMLCanvasElement> {
      if (!webgl || lost) throw new Error("a tiled still needs a live, independent WebGL context");
      const output = window.document.createElement("canvas");
      output.width = across;
      output.height = down;
      const painter = output.getContext("2d");
      if (!painter) throw new Error("the browser could not allocate the still's output canvas");
      const originalRatio = webgl.getPixelRatio();
      // One buffer serves every tile, and an edge tile copies only its corner of
      // it: a buffer resized for an edge tile was a second allocation, held
      // beside the first until the GPU process collected it.
      const bufferWidth = Math.min(tileSize, across);
      const bufferHeight = Math.min(tileSize, down);
      try {
        tiledHeight = down;
        // Size and density set together. `setPixelRatio` resizes the canvas at
        // the size it last had, so moving the density on its own allocates a
        // buffer of the wrong size: restoring density 2 after a 3000 x 2000 tile
        // made a 6000 x 4000 one for nothing.
        webgl.setDrawingBufferSize(bufferWidth, bufferHeight, 1);
        if (webgl.getContext().drawingBufferWidth !== bufferWidth || webgl.getContext().drawingBufferHeight !== bufferHeight)
          throw new Error(`the browser could not allocate a ${bufferWidth} x ${bufferHeight} still tile`);
        for (let top = 0; top < down; top += tileSize) {
          for (let left = 0; left < across; left += tileSize) {
            const tileWidth = Math.min(tileSize, across - left);
            const tileHeight = Math.min(tileSize, down - top);
            // Keep the *same* projection as the full picture. A smaller
            // viewport shifted under the framebuffer gives the tile its
            // full-picture pixels without a second projection rounding a
            // tangent atom's edge onto the next pixel. An edge tile stands in
            // the buffer's bottom-left corner, where GL counts from, so its
            // viewport is the one a buffer of its own size gave it: moved to
            // the top instead, five pixels came out a level apart.
            webgl.setViewport(-left, top + tileHeight - down, across, down);
            draw();
            painter.drawImage(webgl.domElement, 0, bufferHeight - tileHeight, tileWidth, tileHeight, left, top, tileWidth, tileHeight);
          }
        }
      } finally {
        tiledHeight = null;
        webgl.setDrawingBufferSize(width, height, originalRatio);
        sizeWithinBuffer(webgl, width, height);
        fit();
      }
      return output;
    },

    frame(draw) {
      if (pane) {
        pane.schedule(draw);
        return () => pane.unschedule();
      }
      const asked = window.requestAnimationFrame(draw);
      return () => window.cancelAnimationFrame(asked);
    },

    whenRedrawn(handler: () => void): void {
      redraw = handler;
    },

    sendSlice,

    curvePass(shape) {
      if (!CURVE_PASS || !webgl || lost) return null;
      if (!curve || curve.shape.join() !== shape.join()) {
        curve?.pass?.dispose();
        curve = { shape, pass: curvePassFor(webgl, shape) };
      }
      return curve.pass;
    },

    hand(on: boolean): void {
      handOn = on;
    },

    pin(quads: number | null): void {
      pinned = quads;
    },

    detail(detail: Detail): () => void {
      details.add(detail);
      return () => {
        details.delete(detail);
        refiner.cancel();
      };
    },

    get lost() {
      return lost;
    },

    whenRestored(handler: () => void): () => void {
      restored.add(handler);
      return () => restored.delete(handler);
    },

    dispose(): void {
      // The context is handed back now rather than whenever this canvas is
      // collected. A cell re-executed builds its new viewer while the old one
      // is still on the page, so in a notebook already near the browser's cap
      // the difference between releasing the slot here and releasing it at some
      // later garbage collection is whether the new frame draws anything.
      holding?.stop();
      refiner.dispose();
      details.clear();
      restored.clear();
      if (pane) {
        // The page's context is the page's to hand back.
        pane.dispose();
        canvas.remove();
        return;
      }
      if (!webgl) return;
      if (!lost) webgl.forceContextLoss();
      webgl.dispose();
      webgl.domElement.remove();
    },
  };
  return self;
}
