import { libraryRuntime, rootOf, type Runtime } from "../../state/runtime";
import { Object3D, OrthographicCamera, PerspectiveCamera, Scene, type Camera, type WebGLRenderer } from "three";
import { budgetFor, FLOOR, HARDWARE_QUAD, quadPrice, SOFTWARE_QUAD } from "./budget";
import { choose, standInPixels } from "./primitives";
import { leastPixels, showCoverage } from "./coverage";
import type { Detail } from "./detail";
import { refinerFor, type Refiner } from "./refine";
import { multisampledOnto, type Multisampled } from "./target-copy";
import { pageCanvas, type PaneSource } from "./shared";
import { rowSender, rowsOnThePage } from "./rows-upload";
import { compilePrograms, prepareOpening } from "./opening";
import { sliceSender } from "./slice-upload";
import { floatsBeforeUpload } from "./packed-textures";
import { gpuTimer, type GpuTimer } from "./gpu-timer";
import { CURVE_PASS, curvePassFor, type CurvePass } from "./curve-pass";
import { addPhase, timed } from "../../lib/present-profile";
import { probe } from "../../lib/probe";
import { drawnPixels, sizeWithinBuffer, sizeWithoutContext } from "./density";
import { tiledThroughBuffer } from "./tiles";
import { holdWhileSeen, keepRestorable, type Holding } from "./visibility";
import { lensOf } from "../lens";
import { numberInPixel } from "./number-pass";
import { fit as fitCamera, place as placeCamera, runOnUp, stance, FIELD_OF_VIEW, type Stance } from "./camera-math";

import { bandOf, View, Renderer, SLAB, HAND, canvasRenderer, copyOf } from "./renderer-parts";
export type { Renderer, View } from "./renderer-parts";
export { CAMERA_Z, FIELD_OF_VIEW } from "./camera-math";

/**
 * `antialias: false` draws with no multisampling: a picture taken at four or five device pixels per CSS pixel is drawn
 * in half the time, and only the edges of atoms and sticks differ, by a fraction of a CSS pixel. A pane of a split draws
 * into its page's context, which keeps its own. `plainCanvas` makes the canvas with one sample a pixel all the same, for
 * a viewer another backend draws: what WebGL does draw then goes through a target of four (`gl/target-copy.ts`).
 *
 * `keepRows` keeps each group's rows on the page after they are uploaded, for a renderer another backend draws
 * through (`viewer/gpu/backend.ts`), which mirrors them from there.
 *
 * `onDemand` makes no WebGL context until WebGL has a frame or a picture to draw (`Renderer.closeContext`): a context's
 * canvas, its depth and its driver's own memory would stand unused under every frame another backend draws.
 */
export function rendererFor(
  host: HTMLElement, key?: Runtime, { antialias = true, plainCanvas = false, keepRows = false, onDemand = false }: { antialias?: boolean; plainCanvas?: boolean; keepRows?: boolean; onDemand?: boolean } = {},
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
  // A pane's own canvas draws nothing: it is what the pane is laid out and
  // pointed at by, and its page's canvas behind it shows through. Nor does that
  // of a viewer whose context is opened on demand, on a canvas laid over it.
  const canvas = window.document.createElement("canvas");
  if (pane) rootOf(host).dataset.sharedCanvas = "";
  let webgl: WebGLRenderer | null = null;
  let multisampled: Multisampled | null = null;
  const ground = { color: "#ffffff", alpha: 1 };
  // A canvas is inline by default, so the line box under it would leave a few
  // pixels of container showing below the scene and a resize observer chasing
  // its own tail as the two sizes disagreed.
  canvas.style.display = "block";
  host.appendChild(canvas);

  let width = 1;
  let height = 1;
  let density = 1;
  let enlarged = 1;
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
  let ownPrice = HARDWARE_QUAD;
  const price = (): number => (pane ? pane.price() : ownPrice);
  let budget = budgetFor(ownPrice);
  const priced = (quad: number): void => {
    if (quad === ownPrice) return;
    ownPrice = quad;
    budget = budgetFor(quad);
  };
  let handOn = false;
  let pinned: number | null = null;
  const quads = (): number => pinned ?? (pane ? pane.budget() : budget.quads) * (handOn ? HAND : 1);
  // A pinned budget stands for a machine of that size, floor and all.
  const floor = (): number => (pinned !== null ? FLOOR : pane ? pane.floor() : budget.floor);
  // A pane's page refines it, in the page's own frames; see `gl/shared.ts`. Without a context there is no picture of WebGL's to refine.
  const unrefined: Refiner = { schedule() {}, cancel() {}, dispose() {} };
  let refiner: Refiner = pane
    ? { schedule: () => pane.refine(quads()), cancel: () => pane.cancelRefine(), dispose() {} }
    : unrefined;

  /** The pixels this viewer draws into: its own canvas's, or its rectangle of the page's. */
  function drawing(): { width: number; height: number } {
    return pane ? drawnPixels({ width, height }, pane.ratio()) : drawnPixels(webgl?.domElement ?? canvas, null);
  }

  // Out of sight, the context goes back to the browser and the picture stays
  // behind as the canvas's own background, until the context is back and has
  // drawn again; see `gl/visibility.ts`. A pane of a page's canvas holds none.
  let standIn = false;
  // An embedded viewer keeps its context: its page may ask it for a picture out of sight, and holds two at most.
  const embedded = Boolean(key && libraryRuntime(key));
  let holding: Holding | null = null;
  let drawnOnce = false;
  const sendRows = rowSender((rows) => {
    if (!lost) (webgl ?? shared?.renderer)?.initTexture(rows);
  });
  const sendSlice = sliceSender(() => (lost ? null : webgl ?? shared?.renderer ?? null));
  let curve: { shape: readonly [number, number]; pass: CurvePass | null } | null = null;
  /** The card's time for a render and its coverage pass, where a probe asks and the browser can say (`gpu-timer.ts`). */
  let timer: GpuTimer | null = null;

  /** This viewer's WebGL renderer, its context opened now if it is not: on `canvas`, or on demand on one laid over it. */
  function opened(): WebGLRenderer {
    if (webgl) return webgl;
    const onto = onDemand ? window.document.createElement("canvas") : canvas;
    const made = canvasRenderer(onto, antialias && !plainCanvas);
    webgl = made;
    multisampled = antialias && plainCanvas ? multisampledOnto(made) : null;
    made.setClearColor(ground.color, ground.alpha);
    keepRestorable(made);
    onto.addEventListener("webglcontextlost", (event) => {
      event.preventDefault();
      if (webgl !== made) return;
      lost = true;
      holding?.lost();
    });
    onto.addEventListener("webglcontextrestored", () => {
      if (webgl !== made) return;
      lost = false;
      for (const handler of restored) handler();
      holding?.restored();
    });
    lost = standIn = drawnOnce = false;
    holding = holdWhileSeen(canvas, {
      release() {
        if (lost) return;
        if (drawnOnce && !standIn) {
          self.draw();
          onto.style.background = `url(${onto.toDataURL("image/png")}) center / 100% 100%`;
          standIn = true;
        }
        made.forceContextLoss();
      },
      reclaim() {
        made.forceContextRestore();
      },
    }, embedded);
    priced(quadPrice(made.getContext()));
    refiner = refinerFor(made, scene, () => camera, () => details, quads, {
      size: () => drawing(),
      present: (copied, over) => made.render(copied, over),
    }, antialias ? 4 : 0);
    timer = probe ? gpuTimer(made.getContext() as WebGL2RenderingContext) : null;
    if (onDemand) {
      if (window.getComputedStyle(host).position === "static") host.style.position = "relative";
      Object.assign(onto.style, { position: "absolute", left: "0", top: "0", pointerEvents: "none" });
      onto.dataset.backend = "webgl";
      canvas.after(onto);
      made.setPixelRatio(density);
      sizeWithinBuffer(made, width, height);
    }
    return made;
  }

  /** The context given back, with everything made in it. */
  function closed(): void {
    const made = webgl;
    if (!made) return;
    holding?.stop();
    holding = null;
    refiner.dispose();
    refiner = unrefined;
    multisampled?.dispose();
    multisampled = null;
    curve?.pass?.dispose();
    curve = timer = null;
    webgl = null;
    if (!lost) made.forceContextLoss();
    lost = false;
    made.dispose();
    made.domElement.remove();
  }

  function place(): void {
    placeCamera(camera as PerspectiveCamera | OrthographicCamera, stood);
  }

  function fit(): void {
    const shape = { width, height, near, far, front, lens: lensOf(canvas), enlarged };
    stood = fitCamera(camera as PerspectiveCamera | OrthographicCamera, orientation.position.z, shape);
    if (!pane?.posed) return;
    const { position, quaternion } = orientation;
    const view = [subject.position.x, subject.position.y, subject.position.z, position.z, quaternion.x, quaternion.y, quaternion.z, quaternion.w];
    const orthographicNow = camera === orthographic;
    pane.posed(() => ({ view, shape, orthographic: orthographicNow, band: bandOf(canvas) }));
  }

  if (!pane && !onDemand) opened();
  resizeTo(host.clientWidth || 1, host.clientHeight || 1);

  function resizeTo(nextWidth: number, nextHeight: number, pixelRatio?: number, nextEnlarged = 1): void {
    enlarged = nextEnlarged;
    width = Math.max(1, Math.round(nextWidth));
    height = Math.max(1, Math.round(nextHeight));
    if (pane) {
      // The page sets its canvas's size and density; a pane only says how big
      // its own box is, for the camera and for whoever lays out against it.
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      // A presented pane's buffer holds its last picture until the next one is copied in.
      if (!shared!.presented) {
        canvas.width = width;
        canvas.height = height;
      }
      fit();
      return;
    }
    density = pixelRatio ?? density;
    if (onDemand) sizeWithoutContext(canvas, width, height, density);
    if (!webgl) return fit();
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

    refit: fit,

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
      const renderer = webgl ?? shared?.renderer;
      return lost || !renderer ? null : compilePrograms(renderer, scene, camera);
    },

    prepare(signal): Promise<void> {
      place();
      return prepareOpening(webgl ?? shared?.renderer ?? null, scene, subject, details,
        { camera, height: drawing().height, budget: quads(), floor: floor(), price: pinned === null ? price() : undefined }, price() >= SOFTWARE_QUAD, signal);
    },

    draw(exact = false, layOnly = false, measuredExactly = exact, passing = false): void {
      if (lost) return;
      const began = performance.now();
      const own = pane ? null : layOnly ? webgl : opened();
      drawnOnce = true;
      if (standIn) {
        standIn = false;
        if (own) own.domElement.style.background = "";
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
          if (layOnly) { scene.updateMatrixWorld(); if (camera.parent === null) camera.updateMatrixWorld(); } else if (own) {
            const onto = (): void => (timer ? timer.render(scene, () => own.render(scene, camera)) : own.render(scene, camera));
            if (multisampled && subject.visible && !passing) multisampled.render(onto); else onto();
          }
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
            if (!measuredExactly) detail.seen?.({ camera, height: rows, budget: quads(), floor: floor() });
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

    size: () => ({ width, height }),

    numberAt(x, y, { inverse }) {
      const pixels = drawing(), renderer = webgl ?? shared?.renderer;
      return lost || !renderer ? Promise.resolve(null)
        : numberInPixel(renderer, scene, subject, camera, pixels, Math.floor(x * pixels.width / width), Math.floor(y * pixels.height / height), inverse);
    },

    paneRatio: () => (pane ? pane.ratio() : null),

    drawing,

    pictureHeight(height) {
      tiledHeight = height;
    },

    releaseSamples: () => multisampled?.release(),

    onDemand,

    closeContext(): void {
      if (onDemand) closed();
    },

    priced,

    get pixels() {
      return webgl?.domElement ?? canvas;
    },

    snapshot(drawExact?: () => void): Promise<HTMLCanvasElement> {
      // Read now, in the task the exact draw was made in: the buffer is not
      // kept past it.
      if (pane) return pane.snapshot(ground, drawExact);
      const own = opened();
      drawExact?.();
      return Promise.resolve(copyOf(own.domElement));
    },

    async tiledPicture(across, down, tileSize, draw): Promise<HTMLCanvasElement> {
      if (lost) throw new Error("a tiled still needs a live WebGL context");
      tiledHeight = down;
      if (pane) {
        try {
          return pane.tiledPicture(ground, across, down, tileSize, draw);
        } finally {
          tiledHeight = null;
        }
      }
      const own = opened(), originalRatio = own.getPixelRatio();
      try {
        return tiledThroughBuffer(own, across, down, tileSize, draw);
      } finally {
        tiledHeight = null;
        own.setDrawingBufferSize(width, height, originalRatio);
        sizeWithinBuffer(own, width, height);
        fit();
      }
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
      closed();
      details.clear();
      restored.clear();
      // The page's context is the page's to hand back.
      if (pane) {
        refiner.dispose();
        pane.dispose();
      }
      canvas.remove();
    },
  };
  return self;
}
