import { Color, WebGLRenderer, type WebGLRenderTarget, type Camera, type Object3D, type Scene } from "three";
import { captureTarget, pictureOf, snapshotOf } from "./shared-picture";
import { stitched, tileViewport } from "./tiles";
import { bandGlassFor } from "./band-glass";
export { snapshotOf } from "./shared-picture";
import { budgetFor, quadPrice, type Budget } from "./budget";
import { drawingRatio, sizeWithinBuffer, whenHostDensityChanges } from "./density";
import { refinerFor, type Refinable } from "./refine";
import { holdWhileSeen, keepRestorable } from "./visibility";
import { borrowContext } from "./frames";
import type { Band, Shape } from "./camera-math";

/** The split page's gutter in CSS px (`shell/conversation.ts`), which the band above the panes runs on across. */
const BAND_GUTTER = 1;

/**
 * One WebGL context for every pane of a split page.
 *
 * Every pane of a split page is a viewer in the page's own document (see
 * `shell/`). Each would open its own context: three panes would be three
 * contexts, three copies of every program, three canvases for the compositor,
 * and three budgets learning from one display without knowing about each
 * other. Here the page holds one canvas behind every pane and one renderer; a
 * pane keeps a canvas of its own only as the element it is laid out and
 * pointed at by, and draws its own scene into its own rectangle of the page's
 * canvas, served or in a notebook.
 *
 * **The canvas keeps what was drawn** (`preserveDrawingBuffer`), because a pane
 * draws when it has something new to show and not otherwise: a page whose
 * buffer were swapped every frame would lose every pane that did not draw in
 * it. That costs one copy of the page's canvas per frame drawn, where three
 * contexts cost three.
 *
 * **Each pane is drawn as densely as it would be alone**: the page's canvas
 * takes the ratio `drawingRatio` gives its largest pane on screen, not the
 * display's. Three panes are each a small part of the screen, drawn at one and
 * a half where a lone viewer of that size is; at the display's two, the page
 * filled 1.8 times the pixels its panes would have in a notebook and turned at
 * a third of their rate.
 *
 * **One budget for the page.** Every pane's draws in one animation frame are
 * one frame of the page, and the gap to the next is what the display allowed
 * for all of them together; the quads are shared between the panes drawn.
 *
 * **One animation frame for the page.** A pane that has something new to show
 * asks the page for a draw, rather than its own document for a frame, and the
 * page draws every pane due in one callback of its own. One pane's draw that
 * throws is reported and does not keep the others from theirs.
 */

export interface SharedCanvas {
  readonly renderer: WebGLRenderer;
  readonly presented: boolean;
  /** A pane's rectangle of the page's canvas, by the pane's runtime. */
  attach(pane: object, source: PaneSource): SharedPane | null;
  /**
   * Where each pane stands on the page, in CSS pixels; null for a pane put away. `above` is how far the pane's
   * picture runs on up past its top, under glass the page lays over the canvas (`spec/desktop/workspace.md`).
   */
  place(pane: object, rect: PaneRect | null): void;
  /** The page's size, in CSS pixels, and how far the canvas reaches above it for the panes that draw on up. */
  resize(width: number, height: number, above?: number): void;
  forget(pane: object): void;
  /** Live canvas ownership, for lifecycle diagnostics. */
  resources(): { panes: number; waiting: number; due: number };
  dispose(): void;
}

/** What a pane gives its page to draw it by. */
export interface PaneSource {
  /** Draw the pane again as it stands: the page has cleared its rectangle. */
  redraw(): void;
  present?(canvas: HTMLCanvasElement, rect: { x: number; y: number; width: number; height: number }, ratio: number): void;
  readonly scene: Scene;
  camera(): Camera;
  /** The scenes whose rows are chosen per frame, which a refinement draws whole. */
  details(): Iterable<Refinable>;
  /** The two objects a view moves: `subject` carries the translation, `orientation` the pull-back and the turn. */
  readonly subject: Object3D;
  readonly orientation: Object3D;
}

/** Everything a pane's camera is made from, which a split's page can set on the pane's copy itself. */
export interface PaneCamera {
  view: number[];
  shape: Shape;
  orthographic: boolean;
  band: Band;
}

export type Ground = { color: string; alpha: number };

export type PaneRect = { x: number; y: number; width: number; height: number; above?: number };

export interface SharedPane {
  /** Draw a scene into this pane's rectangle, over its own ground, and `above` CSS pixels on up past its top. */
  render(scene: Object3D, camera: Camera, ground: Ground, above?: number): void;
  /** Where this pane stands now, or null while it is put away. */
  readonly rect: PaneRect | null;
  /** How far the next draw may run on up past the pane's top: none while its picture is being captured. */
  above(): number;
  /** Draw this pane in the page's next animation frame, with every other pane due then. */
  schedule(draw: () => void): void;
  /** Take back a draw asked for and not yet made. */
  unschedule(): void;
  /** Quads this pane may spend in the frame about to be drawn. */
  budget(): number;
  /** Quads this pane always may: a scene under this is drawn whole. */
  floor(): number;
  /** What the pane's last draw cost, of what its whole scene costs. */
  drew(cost: number, whole: number): void;
  /** The density the page draws at. */
  ratio(): number;
  /** What a quad costs on the page's card; see `gl/budget.ts`. */
  price(): number;
  /** Draw the pane's whole scene once the page is quiet, `quads` a frame; see `gl/refine.ts`. */
  refine(quads: number): void;
  /** Whatever was being refined is out of date. */
  cancelRefine(): void;
  /**
   * The pane as it stands, drawn exactly and read back. `drawExact`, when given, is the pane's own exact draw: it
   * renders into the picture's target rather than the page's canvas, so the picture costs one draw, not two.
   */
  snapshot(ground: Ground, drawExact?: () => void): Promise<HTMLCanvasElement>;
  /**
   * The pane at `across` by `down` pixels, whatever its rectangle: `drawExact` once a tile of at most `tileSize` a side,
   * into a target of its own, so neither the page's canvas nor the pane's element changes size.
   */
  tiledPicture(ground: Ground, across: number, down: number, tileSize: number, drawExact: () => void): HTMLCanvasElement;
  /**
   * The pane's camera moved; a notebook pane tells its page, which places the
   * pane's copy from it. Given as a way to read it, since reading the band
   * lays the page out and a view the page itself sent needs no answer.
   */
  posed?(camera: () => PaneCamera): void;
  dispose(): void;
}

/** Every page canvas alive, by the way each refits itself to its panes' density. */
const refits = new Set<() => void>();

/**
 * Fit every page canvas to its panes' density again, now, and draw it. A canvas refits when its box changes size,
 * which a page behind other windows is never told (its layout waits for it to be seen); a measurement that changes
 * the density asks here instead.
 */
export function refitPageCanvases(): void {
  for (const refit of refits) refit();
}

whenHostDensityChanges(refitPageCanvases);

export function sharedCanvasFor(host: HTMLElement, presented = false): SharedCanvas {
  // In a same-origin frame the page's context is the top window's, shared by every frame (`gl/frames.ts`): the frame
  // draws into the corner of it and copies each pane's rectangle into its own canvas, which keeps what was drawn.
  const borrowed = borrowContext();
  const renderer = borrowed ? borrowed.renderer : new WebGLRenderer({ antialias: true, alpha: true, stencil: true, preserveDrawingBuffer: true });
  const canvas = renderer.domElement;
  let glass: ReturnType<typeof bandGlassFor> | null = null;
  canvas.className = "shell-canvas";
  host.prepend(canvas);
  renderer.autoClear = false;
  // Out of sight, the page's context goes back to the browser as a lone
  // viewer's does, its picture left behind until every pane has drawn again;
  // see `gl/visibility.ts`. The buffer is kept, so the picture is there to read.
  let standIn = false;
  const holding = presented || borrowed ? { lost() {}, restored() {}, stop() {} } : holdWhileSeen(canvas, {
    release() {
      canvas.style.background = `url(${canvas.toDataURL("image/png")}) center / 100% 100%`;
      standIn = true;
      renderer.forceContextLoss();
    },
    reclaim() {
      renderer.forceContextRestore();
    },
  });
  if (!borrowed) keepRestorable(renderer);
  canvas.addEventListener("webglcontextlost", () => holding.lost());
  canvas.addEventListener("webglcontextrestored", () => {
    holding.restored();
    redrawAll();
  });
  const price = quadPrice(renderer.getContext());
  const budget: Budget = budgetFor(price);
  const panes = new Map<object, { rect: SharedPane["rect"]; redraw: () => void }>();
  const releaseGlassIfEmpty = () => {
    if (panes.size) return;
    glass?.dispose(); glass = null;
  };
  const page = host.ownerDocument.defaultView ?? window;
  /** The page's next animation frame, which a frame sharing the top window's context takes from the top window's one. */
  let unframe = (): void => {};
  const frame = (draw: () => void): number => {
    if (borrowed) {
      unframe = borrowed.schedule(draw);
      return 1;
    }
    return page.requestAnimationFrame(draw);
  };
  /** The draws the page's next animation frame makes, a pane's latest ask each. */
  const due = new Map<object, () => void>();
  let asked = 0;
  const drawDue = (): void => {
    asked = 0;
    const draws = [...due.values()];
    due.clear();
    for (const draw of draws) {
      try {
        draw();
      } catch (error) {
        page.setTimeout(() => {
          throw error;
        });
      }
    }
  };
  /** Where a pane stands before its document has attached to draw there. */
  const waiting = new Map<object, SharedPane["rect"]>();
  let width = 1;
  let height = 1;
  /** How far the canvas stands above the page's own top, in CSS pixels. */
  let top = 0;
  /** A rectangle's foot, in GL's rows from the canvas's bottom, which stays the page's. */
  const foot = (rect: { y: number; height: number }): number => height - top - rect.y - rect.height;
  // One frame of the page is every pane's draws until the next animation frame.
  let frameStarted = -Infinity;
  let frameCost = 0;
  let frameWhole = 0;
  let drawnThisFrame = 1;
  let drawnLastFrame = 1;

  const settle = (now: number): void => {
    if (now - frameStarted < 4) return;
    if (frameStarted > -Infinity) budget.drew(frameStarted, frameCost, frameWhole);
    frameStarted = now;
    frameCost = 0;
    frameWhole = 0;
    drawnLastFrame = Math.max(1, drawnThisFrame);
    drawnThisFrame = 0;
  };

  /** A rectangle of the page's canvas, in CSS pixels from its top, as GL pixels from its bottom. */
  const pixels = (x: number, y: number, rectWidth: number, rectHeight: number) => {
    const ratio = renderer.getPixelRatio();
    return [Math.floor(x * ratio), Math.floor((height - y - rectHeight) * ratio), Math.floor(rectWidth * ratio), Math.floor(rectHeight * ratio)] as const;
  };
  const clearRect = (rect: NonNullable<SharedPane["rect"]>): void => {
    if (borrowed) borrowed.clearOut(...pixels(rect.x, rect.y + top - (rect.above ?? 0), rect.width, rect.height + (rect.above ?? 0)));
    renderer.setScissorTest(true);
    const tall = rect.height + (rect.above ?? 0);
    renderer.setViewport(rect.x, foot(rect), rect.width, tall);
    renderer.setScissor(rect.x, foot(rect), rect.width, tall);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
  };

  /** The density a lone viewer the size of the largest pane on screen would draw at. */
  const density = (): number => {
    let largest: SharedPane["rect"] = null;
    for (const { rect } of panes.values()) {
      if (rect && (!largest || rect.width * rect.height > largest.width * largest.height)) largest = rect;
    }
    return largest ? drawingRatio(largest.width, largest.height, width * height) : drawingRatio(width, height, width * height);
  };

  /** The density the canvas was last fitted for, which a capped buffer may have lowered. */
  let fittedFor = 0;
  const fitCanvas = (): void => {
    fittedFor = density();
    renderer.setPixelRatio(fittedFor);
    sizeWithinBuffer(renderer, width, height);
  };

  /**
   * How many panes share a frame: those the last frame drew, and never fewer
   * than the page shows, since the first frame after a pane appears would
   * otherwise give each pane the whole page's quads.
   */
  const sharers = (): number => {
    let shown = 0;
    for (const other of panes.values()) if (other.rect) shown += 1;
    return Math.max(drawnLastFrame, shown, 1);
  };

  const redrawAll = (): void => {
    borrowed?.clearOut(0, 0, canvas.width, canvas.height);
    renderer.setScissorTest(false);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, true);
    for (const pane of panes.values()) pane.redraw();
  };

  /** Follow the panes on screen to their density, when the largest of them has changed it. */
  const refit = (): void => {
    if (density() === fittedFor) return;
    fitCanvas();
    redrawAll();
  };

  refits.add(refit);

  return {
    renderer,
    presented,
    attach(pane, source) {
      panes.set(pane, { rect: waiting.get(pane) ?? null, redraw: () => source.redraw() });
      waiting.delete(pane);
      const entry = panes.get(pane)!;
      refit();
      /** The pixels the pane draws into: its rectangle, at the page's density. */
      const size = () => {
        const ratio = renderer.getPixelRatio();
        return { width: Math.round((entry.rect?.width ?? 1) * ratio), height: Math.round((entry.rect?.height ?? 1) * ratio) };
      };
      let refineQuads = 1;
      let refineGround: Ground = { color: "#000000", alpha: 0 };
      /** The picture's target while its exact draws are made. */
      let capturing: WebGLRenderTarget | null = null;
      /** `work` with the pane's draws going into a target of `extent` pixels, the page's canvas and clear colour left as they were. */
      const captured = <T>(extent: { width: number; height: number }, work: (target: WebGLRenderTarget) => T): T => {
        const target = captureTarget(extent);
        const clearColor = renderer.getClearColor(new Color());
        const clearAlpha = renderer.getClearAlpha();
        capturing = target;
        try {
          return work(target);
        } finally {
          capturing = null;
          renderer.setRenderTarget(null);
          renderer.setClearColor(clearColor, clearAlpha);
          target.dispose();
        }
      };
      const refiner = refinerFor(renderer, source.scene, source.camera, source.details, () => refineQuads, {
        size, ground: () => refineGround,
        present: (copied, onto) => shared.render(copied, onto, { color: "#000000", alpha: 0 }),
      });
      const shared: SharedPane = {
        get rect() {
          return entry.rect;
        },
        above: () => (capturing ? 0 : Math.max(0, Math.min(entry.rect?.above ?? 0, top))),
        render(scene, camera, ground, above = 0) {
          if (capturing) {
            // A picture's exact draw: into its own target, whole, nothing presented and no budget spent.
            renderer.setRenderTarget(capturing);
            renderer.setClearColor(ground.color, ground.alpha);
            renderer.clear(true, true, true);
            renderer.render(scene, camera);
            return;
          }
          if (scene === source.scene) refineGround = { ...ground };
          const rect = entry.rect;
          if (!rect || rect.width < 1 || rect.height < 1) return;
          if (standIn) {
            standIn = false;
            canvas.style.background = "";
          }
          settle(performance.now());
          drawnThisFrame += 1;
          renderer.setRenderTarget(null);
          renderer.setScissorTest(true);
          const y = foot(rect);
          const tall = rect.height + above;
          renderer.setViewport(rect.x, y, rect.width, tall);
          renderer.setScissor(rect.x, y, rect.width, tall);
          renderer.setClearColor(ground.color, ground.alpha);
          if (above > 0) {
            // Under the tab strip the panes' grounds meet across the gutter, so no divider shows through the glass
            // (user, 2026-11-09: "I can see the split line goes to the top row, which is not good").
            renderer.setScissor(rect.x - BAND_GUTTER, y + rect.height, rect.width + 2 * BAND_GUTTER, above);
            renderer.clear(true, false, false);
            renderer.setScissor(rect.x, y, rect.width, tall);
          }
          renderer.clear(true, true, true);
          renderer.render(scene, camera);
          if (above > 0) (glass ??= bandGlassFor(renderer)).draw(above);
          renderer.setScissorTest(false);
          if (borrowed) {
            borrowed.copyOut(...pixels(rect.x, rect.y + top, rect.width, rect.height));
            if (above > 0) borrowed.copyOut(...pixels(rect.x - BAND_GUTTER, rect.y + top - above, rect.width + 2 * BAND_GUTTER, above));
          }
          if (presented) source.present?.(canvas, rect, renderer.getPixelRatio());
        },
        schedule(draw) {
          due.set(pane, draw);
          if (!asked) asked = frame(drawDue);
        },
        unschedule() {
          due.delete(pane);
        },
        budget() {
          return budget.quads / sharers();
        },
        floor() {
          return budget.floor / sharers();
        },
        drew(cost, whole) {
          frameCost += cost;
          frameWhole += whole;
        },
        ratio: () => renderer.getPixelRatio(),
        price: () => price,
        refine(quads) {
          refineQuads = quads;
          refiner.schedule();
        },
        cancelRefine() {
          refiner.cancel();
        },
        snapshot(ground, drawExact) {
          if (!drawExact) return Promise.resolve(snapshotOf(renderer, source.scene, source.camera(), ground, size()));
          return Promise.resolve(captured(size(), (target) => {
            drawExact();
            return pictureOf(renderer, target, ground, size());
          }));
        },
        tiledPicture(ground, across, down, tileSize, drawExact) {
          if (renderer.getContext().isContextLost()) throw new Error("a tiled still needs a live WebGL context");
          return captured({ width: Math.min(tileSize, across), height: Math.min(tileSize, down) }, (target) =>
            stitched(across, down, tileSize, (tile, painter) => {
              target.viewport.set(...tileViewport(tile, across, down));
              drawExact();
              painter.drawImage(pictureOf(renderer, target, ground, tile), tile.left, tile.top);
            }));
        },
        dispose() {
          const rect = entry.rect;
          refiner.dispose();
          panes.delete(pane);
          releaseGlassIfEmpty();
          due.delete(pane);
          // The frame still stands where it stood, for whatever draws in it next.
          if (canvases.has(pane)) waiting.set(pane, rect);
          if (rect) clearRect(rect);
          refit();
        },
      };
      return shared;
    },
    place(pane, rect) {
      const entry = panes.get(pane);
      if (!entry) {
        waiting.set(pane, rect);
        return;
      }
      const before = entry.rect;
      const same = before && rect && before.x === rect.x && before.y === rect.y && before.width === rect.width && before.height === rect.height && (before.above ?? 0) === (rect.above ?? 0);
      if (same || (!before && !rect)) return;
      entry.rect = rect;
      if (density() !== fittedFor) fitCanvas();
      // A pane moved leaves its old pixels where it stood; the page is drawn
      // again whole rather than working out what each move uncovered.
      redrawAll();
    },
    forget(pane) {
      const rect = panes.get(pane)?.rect;
      panes.delete(pane); waiting.delete(pane); due.delete(pane); canvases.delete(pane);
      releaseGlassIfEmpty();
      if (rect) clearRect(rect);
      refit();
    },
    resources: () => ({ panes: panes.size, waiting: waiting.size, due: due.size }),
    resize(nextWidth, nextHeight, above = 0) {
      top = Math.max(0, above);
      width = nextWidth;
      height = nextHeight + top;
      canvas.style.top = top ? `${-top}px` : "";
      fitCanvas();
      redrawAll();
    },
    dispose() {
      glass?.dispose();
      refits.delete(refit);
      holding.stop();
      panes.clear();
      waiting.clear();
      due.clear();
      if (asked) borrowed ? unframe() : page.cancelAnimationFrame(asked);
      if (borrowed) borrowed.dispose();
      else {
        renderer.dispose();
        renderer.forceContextLoss();
      }
      canvas.remove();
    },
  };
}

const canvases = new WeakMap<object, SharedCanvas>();

/** Say that the scene `pane` stands for is drawn into `canvas`, its page's one context. */
export function drawInto(pane: object, canvas: SharedCanvas): void {
  canvases.set(pane, canvas);
}

/** The page's shared canvas a pane's scene is drawn into, or null for a viewer with a context of its own. */
export function pageCanvas(pane: object): SharedCanvas | null {
  return canvases.get(pane) ?? null;
}
