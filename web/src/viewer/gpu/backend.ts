import { holdsPoints, isWithin, itemsOf, ordered, type Found } from "./scene-items";
import { screenEffectsOf } from "./screen-effects-view";
import { htmlBoot } from "../../state/html-boot";
import { GOVERNOR_STEPS } from "../gl/governor";
/**
 * A WebGL renderer that hands a scene to WebGPU when WebGPU can draw all of it
 * (`spec/rendering/webgpu.md`).
 *
 * The WebGL renderer stays the whole viewer: camera, subject, scene, picking,
 * framing and every hook keep reading it. Before each frame this asks whether
 * everything the frame would show is a mesh drawn with `sphereMaterial` or
 * `cylinderMaterial` (tagged `userData.imposter`, `gl/imposters.ts`) or a
 * mark badge. If so, WebGL
 * clears its canvas and WebGPU draws those meshes, in three's own order, on a
 * canvas laid over it that lets the pointer through; if not, WebGL draws as it
 * always has and the WebGPU canvas is hidden. A viewer with a canvas of its own
 * holds no WebGL context while WebGPU draws it (`Renderer.onDemand`): one is
 * opened for a frame or a picture WebGPU cannot draw, and given back at the
 * next frame it can. A group's opaque atoms and bonds
 * (`gl/scene.ts` `Batch`) are culled; everything else is drawn whole. A
 * snapshot is the frame WebGPU draws when it draws; a tiled picture is WebGL's.
 */
import { addGpu, currentPresent, timed } from "../../lib/present-profile";
import { probe } from "../../lib/probe";
import {
  Color,
  type Mesh, type ShaderMaterial, type Texture,
} from "three";
import type { Renderer } from "../gl/renderer";
import { pointSeen, viewDepthOf } from "../gl/number-pass";
import { adapterPrice } from "../gl/budget";
import { drawerFor, type Drawer, type FrameView, type Item, type Timing } from "./drawer";
import { CULLS } from "./backend-choice";
import { record } from "./backend-drawn";

/** With a probe, every this many presents is timed on the card; `window.__CAVITAS_PROBE_EVERY__` (read once) sets another. */
const PROFILE_EVERY = Math.max(1, Math.round(Number(htmlBoot("__CAVITAS_PROBE_EVERY__") ?? 4)) || 4);
import { webGpuTiles } from "./backend-tiles";

export { askedBackend, pointsRefusalOf, wantsWebGpu, webGlMultisampled, type Backend } from "./backend-choice";
export { captureWebGpu, drawnBy, loseWebGpu, timeWebGpu, webGpuBytes, webGpuCard, type Drawn } from "./backend-drawn";

/**
 * What a frame costs the card, in ms, from which its smaller frames' pipelines are made ahead: half the governor's budget
 * (`gl/governor.ts`). A scene drawn faster is never drawn smaller, and the smaller frame's pipelines would be held
 * for the life of the page all the same.
 */
const WARM_FROM_MS = 7;
/** How many times an export reads the rows back before it gives up. */
const RESTORES = 8;
/** How many times a points scene's lost or failed device is asked for again before the viewer gives up on it. */
const POINTS_RESTARTS = 2;

/**
 * `gl` drawing through WebGPU wherever it can, on a canvas over `host`. A `lazy` one (`auto`) asks for a device only
 * once it holds a points scene, and draws everything else with WebGL as a viewer without WebGPU does. `antialias: false`
 * draws this viewer's frames at one sample a pixel, whatever else shares its device.
 */
export function withWebGpu(gl: Renderer, host: HTMLElement, { lazy = false, antialias = true }: { lazy?: boolean; antialias?: boolean } = {}): Renderer {
  const canvas = window.document.createElement("canvas");
  canvas.dataset.backend = "webgpu";
  Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none", display: "none" });
  let drawer: Drawer | null = null;
  let disposed = false;
  // A frame drawn smaller (gl/governor.ts) draws through pipelines of its own sample count, which a card compiles the
  // first time one is drawn: seconds on some, in the middle of the first drag. One such frame is drawn a second after a
  // scene's first whole frame, and the whole frame again straight after it in the same task, so the screen never shows
  // it and the first drag finds them made.
  let warmedFor = "";
  /** What the last whole frame drew, as `warmedFor` names it, and the last of these whose frame was drawn again to be timed. */
  let shown = "", timedAgain = "";
  /** Whether WebGL has drawn a frame since rows began going to the card. */
  let drawnWhileUploading = false;
  /** Whether the last frame waited for its rows, drawing nothing. */
  let waiting = false;
  /** `window.__CAVITAS_WARM__ = false`, read once at boot, leaves the warming frame out: for checks. */
  const WARM = htmlBoot("__CAVITAS_WARM__") !== false;
  let warming: ReturnType<typeof setTimeout> | undefined;
  let warmingNow = false;
  let failed = lazy ? "auto: no points scene" : "starting";
  // Until the device answers, WebGL lays each frame and draws nothing: a frame it drew would upload every row and
  // position texture to the card, where they would stay beside WebGPU's own copies for the life of the page.
  let starting = false;
  /** Resolves once the device has answered, whatever it said. */
  let begun = Promise.resolve();
  /** When the first frame with a points scene's atoms on it was drawn, in the page's milliseconds. */
  let pointsAt: number | null = null;
  let restarts = 0;
  const start = (): void => {
    starting = true;
    failed = "starting";
    begun = drawerFor(canvas, () => wrapped.draw(), antialias, gl.onDemand).then(
      (made) => {
        if (disposed) { made?.dispose(); return; }
        drawer = made;
        if (made && gl.onDemand) gl.priced(adapterPrice(made.card));
        // Over the host only once the device is up: a viewer whose device fails has no second canvas to leave behind.
        if (made && !canvas.parentElement) {
          if (window.getComputedStyle(host).position === "static") host.style.position = "relative";
          // Under the words and the key, which may have been written before the device answered (`viewer/live-text.ts`, `viewer/live-key.ts`).
          host.insertBefore(canvas, host.querySelector(":scope > :is([data-cavitas-text], [data-cavitas-key])"));
        }
        starting = false;
        failed = made ? "" : "no WebGPU adapter";
        wrapped.draw();
      },
      (error) => {
        starting = false;
        failed = `WebGPU failed: ${String(error)}`;
        wrapped.draw();
      },
    );
  };
  if (!lazy) start();
  const ground = { color: new Color("#ffffff"), alpha: 1 };
  /** The items and view of the last frame WebGPU drew, for a tiled picture to draw again tile by tile. */
  let laid: { items: Item[]; view: FrameView } | null = null;
  let exporting = 0;
  let glHasDrawn = false;

  const copyOf = (source: HTMLCanvasElement): HTMLCanvasElement => {
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    copy.getContext("2d")!.drawImage(source, 0, 0);
    return copy;
  };
  /** A picture waits for the device and for the rows on their way to it: until they are there WebGL draws the frame, and rounds it otherwise. */
  const readyForPicture = async (): Promise<void> => {
    await begun;
    const found = drawer && !drawer.error ? itemsOf(gl.scene, gl.camera) : "";
    if (typeof found !== "string") await drawer!.rowsSent(found);
  };
  const show = (on: boolean) => (canvas.style.display = on ? "block" : "none");
  /** A points scene is pictured by WebGPU alone: WebGL holds none of its atoms. */
  const refusePoints = (): void => {
    if (!holdsPoints(gl.subject)) return;
    throw new Error(`the points scene is not on the card yet (${record.drawn.reason || "its columns are being sent"}); take the picture again`);
  };

  /** Every group's row texture in the subject, drawn this frame or not (`gl/scene.ts` `Batch`). */
  const aliveRows = (): Set<Texture> => {
    const alive = new Set<Texture>();
    gl.subject.traverse((object) => {
      if (!object.userData.batch && !object.userData.batchOfTwin) return;
      const rows = ((object as Mesh).material as ShaderMaterial).uniforms?.instanceRows?.value as Texture | null;
      if (rows) alive.add(rows);
    });
    return alive;
  };
  /** Whoever rebuilds the scene when WebGL's context comes back; asked as well when the rows WebGPU held are lost. */
  const rebuilds = new Set<() => void>();
  let rebuilding = false;
  const rowsAway = (): boolean => Boolean(drawer?.holding(aliveRows()));
  /**
   * Whether WebGL can draw the subject now. Rows held only on the card are read back first, and the frame is drawn
   * again once they are; with the device gone they cannot be, and the scene is built again.
   */
  const rowsReady = (exact: boolean): boolean => {
    if (!drawer || !rowsAway()) return true;
    if (drawer.error) {
      if (!rebuilding) for (const rebuild of rebuilds) rebuild();
      rebuilding = true;
      return false;
    }
    void drawer.restore().catch(() => undefined).then(() => wrapped.draw(exact));
    return false;
  };
  /**
   * Read the rows held only on the card back for an export WebGL draws, and call `take` in the task they are found there
   * in: a frame WebGPU draws while the page waits lets them go again.
   */
  const withRows = async <T>(take: () => T): Promise<T> => {
    for (let tries = 0; rowsAway(); tries += 1) {
      if (drawer!.error) {
        rowsReady(true);
        throw new Error("the GPU was lost and the scene is being built again; take the picture again");
      }
      if (tries === RESTORES) throw new Error("the scene's rows did not come back off the card; take the picture again");
      await drawer!.restore();
    }
    return take();
  };
  const drawGl = (exact: boolean, reason: string, passing = false) => {
    if (!rowsReady(exact)) return;
    rebuilding = false;
    show(false);
    record.drawn = { backend: "webgl", reason, batches: 0 };
    gl.draw(exact, false, exact, passing);
    glHasDrawn = true;
    glClear = true;
  };
  /**
   * WebGL's own copies of the subject's textures, uploaded to draw an export, given back once it is drawn while WebGPU
   * draws the frames: WebGPU holds its own, and WebGL uploads them again only for the next export. The context goes with
   * them where it was opened for that export.
   */
  const releaseGl = (): void => {
    if (!drawer || exporting) return;
    gl.releaseSamples();
    gl.subject.traverse((object) => {
      for (const material of [(object as Mesh).material ?? []].flat()) {
        material.userData.releaseRegionTarget?.();
        for (const uniform of Object.values((material as ShaderMaterial).uniforms ?? {})) {
          if ((uniform.value as Texture | null)?.isTexture) (uniform.value as Texture).dispose();
        }
      }
    });
    gl.closeContext();
  };
  const exported = async (take: () => Promise<HTMLCanvasElement>): Promise<HTMLCanvasElement> => {
    exporting += 1;
    try {
      return await take();
    } finally {
      exporting -= 1;
      glClear = true;
      releaseGl();
    }
  };
  /**
   * Whether WebGL's canvas must be cleared by the next frame WebGPU draws: after a frame WebGL drew, a change of
   * background, and for a pane of a shared canvas, whose rectangle is cleared every frame.
   */
  let glClear = true;
  /**
   * WebGL's frame laid with the subject hidden: camera, matrices, uniforms and primitives. With `clear` WebGL renders
   * the empty frame, clearing its canvas; without, nothing is drawn: a frame of a hidden 4x multisampled canvas cost the
   * card a clear and a resolve under every WebGPU frame (`spec/rendering/md60.md`). `exact` is the frame's own: a frame
   * on screen measures its coverage range from the brick boxes (`gl/coverage.ts` `leastPixels`).
   */
  const layOnly = (clear = true, exact = true): void => {
    gl.subject.visible = false;
    try {
      timed("lay", () => gl.draw(true, !clear, exact));
    } finally {
      gl.subject.visible = true;
    }
  };

  const wrapped: Renderer = {
    ...gl,
    get canvas() {
      return gl.canvas;
    },
    get frameCost() {
      return record.drawn.backend === "webgpu" ? drawer?.finishedIn ?? null : null;
    },
    drawShare: 1,
    get drawnWhole() {
      return gl.drawnWhole && !starting && !waiting && !(canvas.style.display === "block" && drawer!.filling);
    },
    get camera() {
      return gl.camera;
    },
    get pixels() {
      return canvas.style.display === "block" ? canvas : gl.pixels;
    },
    // While WebGPU draws, a staged frame is mirrored whole at its swap (`gpu/drawer.ts`): WebGL's copy waits for a frame it draws.
    // WebGPU reads the four frames itself; the pass is WebGL's.
    // A points scene's frames go to WebGPU packed (`points/frames.ts`), never to WebGL, whether or not its device is up yet.
    curvePass: (shape) => ((drawer && !drawer.error) || starting || (lazy && holdsPoints(gl.subject)) ? null : gl.curvePass(shape)),
    // While WebGPU draws, a staged frame's slices go to its card ahead of the swap (`gpu/stage-upload.ts`).
    sendSlice: (texture, first, count) => drawer && !drawer.error ? timed("upload", () => drawer!.stageSlice(texture, first, count))
      : starting || (lazy && holdsPoints(gl.subject)) ? false : gl.sendSlice(texture, first, count),
    get lost() {
      return gl.lost;
    },
    get standoff() {
      return gl.standoff;
    },
    whenRestored(handler) {
      rebuilds.add(handler);
      const stop = gl.whenRestored(handler);
      return () => {
        rebuilds.delete(handler);
        stop();
      };
    },
    background(color, alpha = 1) {
      ground.color.set(color);
      ground.alpha = alpha;
      glClear = true;
      gl.background(color, alpha);
    },
    draw(exact = false) {
      if (disposed) return;
      if (exporting) return drawGl(true, "export");
      if (lazy && !drawer && !starting && failed === "auto: no points scene") {
        if (!holdsPoints(gl.subject)) return drawGl(exact, failed);
        start();
      }
      // A points scene has no WebGL picture to fall back on: its lost or failed device is asked for again, and its
      // columns put on the new card (`viewer/points/frame.ts`), rather than the WebGL scene built.
      const regionLost = drawer?.error?.startsWith("device lost:") && typeof itemsOf(gl.scene, gl.camera) !== "string" &&
        (itemsOf(gl.scene, gl.camera) as Found[]).some(item => item.kind === "regions");
      if (drawer?.error && restarts < POINTS_RESTARTS && (holdsPoints(gl.subject) || regionLost)) {
        restarts += 1;
        const lost = drawer;
        drawer = null;
        lost.dispose();
        if (regionLost) for (const rebuild of rebuilds) rebuild();
        start();
      }
      if (!drawer && starting) {
        show(false);
        record.drawn = { backend: gl.onDemand ? "none" : "webgl", reason: "starting", batches: 0 };
        return layOnly(!gl.onDemand);
      }
      if (!drawer) return drawGl(exact, failed);
      if (drawer.error) return drawGl(exact, `WebGPU error: ${drawer.error}`);
      // WebGL lays the frame (camera, matrices, uniforms, each twinned mesh's primitive) and, once after WebGL drew,
      // clears its canvas; WebGPU draws it. The subject is hidden whole: a twinned mesh hidden on its own is shown again by
      // the frame's choice of primitive (gl/primitives.ts choose), and WebGL then drew every atom a second time under the
      // WebGPU canvas. A laid frame that clears hides the meshes outside the subject that WebGPU draws too.
      // A context opened on demand is closed once this frame is drawn, its canvas with it, so there is nothing to clear.
      const clear = (glClear && !gl.onDemand) || gl.paneRatio() !== null;
      const asked = clear ? timed("items", () => itemsOf(gl.scene, gl.camera)) : [];
      if (typeof asked === "string") return drawGl(exact, asked);
      const outside = asked.map((item) => item.mesh).filter((mesh) => !isWithin(mesh, gl.subject));
      for (const mesh of outside) mesh.visible = false;
      try {
        layOnly(clear, exact);
      } finally {
        for (const mesh of outside) mesh.visible = true;
      }
      glClear = false;
      // Taken now this frame has chosen its primitives: a mesh the size rule leaves out whole is not an item.
      const found = timed("items", () => itemsOf(gl.scene, gl.camera));
      if (typeof found === "string") return drawGl(exact, found);
      const screen = screenEffectsOf(found, gl.camera);
      // Large rows mirror in pages off the card; WebGL draws the frame until they are all on it.
      // While rows go to the card WebGL draws the frame once; a moving draw after it keeps that picture, as each WebGL
      // frame of a heavy scene held the card the upload waits on (seconds a frame on a slow card). A picture still draws.
      // A layer's pieces on their way are left out until they are there: the atoms never go back to WebGL for them.
      const items = exact ? screen.items : screen.items.filter((item) => item.kind !== "pieces" || drawer!.mirrorsReady([item]));
      waiting = !(exact ? drawer.mirrorsNow(items) : drawer.mirrorsReady(items));
      // The picture before stays until the rows are there, when the card asks for this frame again.
      if (waiting && gl.onDemand && !exact) {
        record.drawn = { backend: "none", reason: "rows uploading", batches: 0 };
        return;
      }
      if (waiting) {
        if (!exact && drawnWhileUploading) {
          record.drawn = { backend: "webgl", reason: "rows uploading", batches: 0 };
          return;
        }
        drawnWhileUploading = true;
        return drawGl(exact, "rows uploading", !exact);
      }
      drawnWhileUploading = false;
      for (const item of found) item.modelView.multiplyMatrices(gl.camera.matrixWorldInverse, item.mesh.matrixWorld);
      const surface = gl.drawing();
      laid = {
        items: timed("items", () => ordered(warmingNow ? items.filter((item) => item.kind !== "density") : [...items], gl.camera)),
        view: {
          projection: gl.camera.projectionMatrix,
          width: exact ? surface.width : Math.max(1, Math.round(surface.width * (wrapped.drawShare ?? 1))),
          height: exact ? surface.height : Math.max(1, Math.round(surface.height * (wrapped.drawShare ?? 1))),
          share: exact ? 1 : wrapped.drawShare ?? 1,
          surface,
          progressive: !exact,
          warming: warmingNow,
          farLattice: found.find((item) => item.mesh.userData.lattice)?.mesh.userData.lattice as number[][] | undefined,
          cssHeight: gl.camera.userData.cssHeight as number | undefined,
          background: [ground.color.r, ground.color.g, ground.color.b, ground.alpha],
          effects: screen.effects,
        },
      };
      // With a probe, one frame in `PROFILE_EVERY` (four) is timed on the card, pass by pass (`lib/present-profile.ts`).
      const present = currentPresent();
      const profiled = probe && !record.timing && ++record.profiledFrames % PROFILE_EVERY === 0
        ? (made: Timing | null) => {
          if (!made) return;
          addGpu("webgpu", made.ms, present);
          for (const [pass, ms] of Object.entries(made.passes)) addGpu(`webgpu:${pass}`, ms, present);
        }
        : null;
      timed("submit", () => drawer!.draw(laid!.items, laid!.view, !CULLS, record.timing ?? profiled ?? undefined));
      record.timing = null;
      if (glHasDrawn) { releaseGl(); glHasDrawn = false; }
      // The groups' rows now live on the card alone.
      drawer.letGo(found.filter((item) => item.mesh.userData.batch || item.mesh.userData.batchOfTwin)
        .flatMap((item) => (item.rows ? [item.rows] : [])), aliveRows());
      show(true);
      record.drawer = drawer;
      if (!exact && (wrapped.drawShare ?? 1) === 1) shown = found.map((item) => `${item.kind}:${(item.material as unknown as { id: number }).id}`).join(" ");
      if (WARM && shown !== warmedFor && warming === undefined && !drawer.error) {
        warming = setTimeout(() => {
          warming = undefined;
          if (disposed || (wrapped.drawShare ?? 1) !== 1 || (drawer?.finishedIn ?? 0) < WARM_FROM_MS) return;
          // A scene's first frame is timed with its pipelines being made, so it is timed once more before it is called slow.
          if (timedAgain !== shown) {
            timedAgain = shown;
            wrapped.draw(false);
            return;
          }
          warmedFor = shown;
          wrapped.drawShare = GOVERNOR_STEPS[GOVERNOR_STEPS.length - 1];
          warmingNow = true;
          try { wrapped.draw(false); } finally { wrapped.drawShare = 1; warmingNow = false; }
          wrapped.draw(false);
        }, 1000);
      }
      const points = found.some((item) => item.points);
      if (points && !drawer.pointsPending && (pointsAt === null || record.drawn.pointsPending !== false)) pointsAt = performance.now();
      record.drawn = { backend: "webgpu", reason: "", batches: found.length,
        ...(points ? { points: true, pointsPending: drawer.pointsPending, pointsAt, restarts, played: drawer.pointsPlayed } : {}),
        drawnAt: performance.now() };
    },
    async numberAt(x, y, lattice) {
      if (record.drawn.backend !== "webgpu" || !drawer || !laid) return gl.numberAt(x, y, lattice);
      const { width, height } = laid.view.surface ?? laid.view, box = gl.size();
      const across = Math.floor(x * width / box.width), down = Math.floor(y * height / box.height);
      const seen = pointSeen(gl.camera, gl.subject, 2 * (across + 0.5) / width - 1, 1 - 2 * (down + 0.5) / height);
      const found = await drawer.numberAt(across, down, lattice.matrix);
      return found && { mesh: (found.item as Found).mesh, number: found.number, image: found.image, point: seen(viewDepthOf(gl.camera, found.depth)) };
    },
    pictureReady: readyForPicture,
    async snapshot(drawExact?: () => void) {
      await readyForPicture();
      drawExact?.();
      // The frame WebGPU draws, copied in the task it was drawn in as WebGL's is: the picture is the screen's, and
      // WebGL never uploads the scene for it.
      if (drawer && !drawer.error) {
        wrapped.draw(true);
        if (record.drawn.backend === "webgpu" && !record.drawn.pointsPending) return copyOf(canvas);
      }
      refusePoints();
      return withRows(() => exported(() => {
        gl.draw(true);
        return gl.snapshot();
      }));
    },
    async tiledPicture(across, down, tileSize, draw) {
      await readyForPicture();
      // Laid once with the size rule measured on the whole picture, as WebGL's tiles are, then drawn by WebGPU tile by
      // tile, each copied in the task it was drawn in.
      if (drawer && !drawer.error) {
        gl.pictureHeight(down);
        try {
          draw();
        } finally {
          gl.pictureHeight(null);
        }
        if (record.drawn.backend === "webgpu" && laid) {
          return webGpuTiles(drawer, canvas, laid, across, down, tileSize, () => wrapped.draw(true));
        }
      }
      refusePoints();
      return withRows(() => exported(() => gl.tiledPicture(across, down, tileSize, draw)));
    },
    dispose() {
      disposed = true;
      clearTimeout(warming);
      drawer?.dispose();
      if (record.drawer === drawer) record.drawer = null;
      laid = null;
      canvas.remove();
      gl.dispose();
    },
  };
  return wrapped;
}
