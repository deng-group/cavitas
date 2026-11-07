import { htmlBoot } from "../../state/html-boot";
/**
 * A WebGL renderer that hands a scene to WebGPU when WebGPU can draw all of it
 * (`spec/rendering/webgpu.md`).
 *
 * The WebGL renderer stays the whole viewer: camera, subject, scene, picking,
 * framing and every hook keep reading it. Before each frame this asks whether
 * everything the frame would show is a mesh drawn with `sphereMaterial` or
 * `cylinderMaterial` (tagged `userData.imposter`, `gl/imposters.ts`) or a
 * cavity badge. If so, WebGL
 * clears its canvas and WebGPU draws those meshes, in three's own order, on a
 * canvas laid over it that lets the pointer through; if not, WebGL draws as it
 * always has and the WebGPU canvas is hidden. A group's opaque atoms and bonds
 * (`gl/scene.ts` `Batch`) are culled; everything else is drawn whole. A
 * snapshot is the frame WebGPU draws when it draws; a tiled picture is WebGL's.
 */
import { addGpu, currentPresent, timed } from "../../lib/present-profile";
import { probe } from "../../lib/probe";
import {
  Color, Matrix4, NormalBlending, Vector3,
  type BufferGeometry, type Camera, type DataTexture, type Mesh, type Object3D, type ShaderMaterial, type Texture,
} from "three";
import type { Renderer } from "../gl/renderer";
import { PARTS_DEPTH_LAYER } from "../gl/parts-depth";
import type { Batch } from "../gl/scene";
import { drawerFor, type Drawer, type FrameView, type Item, type Timing } from "./drawer";
import type { PointsShown } from "../points/scene";

export type Backend = "auto" | "webgl" | "webgpu";

const BACKENDS: readonly Backend[] = ["auto", "webgl", "webgpu"];

/** Which renderer the page asked for at boot (`window.__CAVITAS_RENDERER__`). */
export const askedBackend: Backend = (() => {
  const asked = htmlBoot("__CAVITAS_RENDERER__");
  if (asked === undefined) return "auto";
  if (!BACKENDS.includes(asked as Backend)) throw new Error(`__CAVITAS_RENDERER__ is ${BACKENDS.join(", ")}, not ${JSON.stringify(asked)}`);
  return asked as Backend;
})();

/** Whether WebGPU culls (`window.__CAVITAS_CULL__`, read once at boot; false draws every row, for a benchmark). */
const CULLS = htmlBoot("__CAVITAS_CULL__") !== false;

/** Whether `auto` uses WebGPU yet: not until its checks pass. */
const AUTO_USES_WEBGPU = false;

export const wantsWebGpu = (): boolean => askedBackend === "webgpu" || (askedBackend === "auto" && AUTO_USES_WEBGPU);

/**
 * Why a lone viewer cannot draw a points scene (`viewer/points/`), or null where it can: under `auto` such a scene
 * alone asks for a WebGPU device.
 */
export const pointsRefusalOf = (onPage: boolean): string | null =>
  onPage ? "a split pane on its page's canvas"
    : askedBackend === "webgl" ? "__CAVITAS_RENDERER__ is webgl"
      : typeof navigator === "undefined" || !navigator.gpu ? "no WebGPU in this browser" : null;

/** How many times a points scene's lost or failed device is asked for again before the viewer gives up on it. */
const POINTS_RESTARTS = 2;

/** What drew the last frame, for a check to read. */
export interface Drawn {
  backend: "webgl" | "webgpu";
  /** Why WebGPU did not, when it did not. */
  reason: string;
  batches: number;
  /** A points scene drawn from its columns (`viewer/points/`). */
  points?: boolean;
  /** Its columns not on the card yet: the frame drew none of its atoms. */
  pointsPending?: boolean;
  /** When its atoms were last drawn after their columns reached a card, in the page's milliseconds (`performance.now`). */
  pointsAt?: number | null;
  /** How many times a lost or failed device was asked for again for it. */
  restarts?: number;
  /** When this frame was drawn, in the page's milliseconds. */
  drawnAt?: number;
  /** A played points scene: whether the frame was drawn from the run's frames, why not, and frames sent to the card. */
  played?: { moving: boolean; waiting: string | null; sent: number } | null;
}

let lastDrawn: Drawn = { backend: "webgl", reason: "not asked", batches: 0 };
export const drawnBy = (): Drawn => lastDrawn;
let lastDrawer: Drawer | null = null;
let timing: ((timing: Timing | null) => void) | null = null;
let profiledFrames = 0;
/** The GPU time of the WebGPU frame `work` draws, in all and per pass, or null where it draws none with WebGPU. */
export const timeWebGpu = (work: () => void): Promise<Timing | null> =>
  new Promise((resolve) => {
    timing = resolve;
    work();
    if (timing === resolve) {
      timing = null;
      resolve(null);
    }
  });
/** The last WebGPU frame drawn again and read back, culled unless `whole`, for a check; null where WebGPU has drawn nothing. */
export const captureWebGpu = (whole = false) => lastDrawer?.capture(whole) ?? Promise.resolve(null);
/** The bytes the WebGPU drawer holds on the card, by what they hold; null where WebGPU has drawn nothing. */
export const webGpuBytes = (): Record<string, number> | null => lastDrawer?.held() ?? null;
/** The last drawer's device destroyed, as a lost one is: for a check of what follows. */
export const loseWebGpu = (): void => lastDrawer?.lose();

const isDrawable = (object: Object3D): boolean =>
  (object as Mesh).isMesh === true || (object as { isPoints?: boolean }).isPoints === true ||
  (object as { isLine?: boolean }).isLine === true || (object as { isSprite?: boolean }).isSprite === true;

interface Found extends Item {
  readonly mesh: Mesh;
  readonly modelView: Matrix4;
}

/** What `three` would draw of `scene`, as items for WebGPU, or every reason WebGPU cannot draw it, joined. */
function itemsOf(scene: Object3D, camera: Camera): Found[] | string {
  const refusals = new Set<string>();
  const items: Found[] = [];
  scene.traverseVisible((object) => {
    if (!isDrawable(object)) return;
    const material = (object as Mesh).material as ShaderMaterial | ShaderMaterial[] | undefined;
    // An edged part's silhouette for the parts depth: on its own layer, its material hidden from the scene's draw.
    const partsWriter = object.layers.isEnabled(PARTS_DEPTH_LAYER) && !Array.isArray(material) && Boolean(material?.userData.imposter);
    if (!partsWriter && !object.layers.test(camera.layers)) return;
    if (!material || (!partsWriter && (Array.isArray(material) ? material.every((one) => !one.visible) : !material.visible))) return;
    // A pass that writes nothing (the hook the parts depth hangs off) draws nothing.
    if (!Array.isArray(material) && !material.colorWrite && !material.depthWrite && !material.stencilWrite) return;
    if (!Array.isArray(material) && material.userData.regionEdge) {
      items.push({ kind: "region-edge", material, rows: null, geometry: null, topology: null,
        count: 3, culled: false, partsWriter: false, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    if (!Array.isArray(material) && material.userData.region) {
      items.push({ kind: "regions", material, rows: null, geometry: (object as Mesh).geometry,
        topology: "triangle-list", count: 3, culled: false, partsWriter: false,
        mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    const kind = Array.isArray(material) ? undefined
      : (material.userData.imposter as "sphere" | "cylinder" | "badge" | "surface" | "line" | "coverage" | "points" | undefined);
    if (kind === "points") {
      const shown = object.userData.points as PointsShown;
      items.push({ kind: "points", material: material as ShaderMaterial, rows: null, geometry: null, topology: null, count: shown.source.points,
        culled: false, partsWriter: false, points: shown, mesh: object as Mesh, modelView: new Matrix4() });
      return;
    }
    if (kind === "coverage") {
      refusals.add("the coverage pass of atoms under the size rule (gl/coverage.ts)");
      return;
    }
    if (!kind || Array.isArray(material)) {
      const shader = ((Array.isArray(material) ? material[0] : material) as ShaderMaterial).vertexShader ?? "";
      refusals.add(`draws a ${object.type} that is not an imposter (${object.name || shader.slice(0, 60).replace(/\s+/g, " ").trim()})`);
      return;
    }
    const batch = (object.userData.batch ?? object.userData.batchOfTwin) as Batch | undefined;
    const before = refusals.size;
    if (kind === "badge" && !(material.uniforms.atlas?.value as { image?: unknown } | null)?.image) refusals.add("badge atlas not drawn yet");
    if (material.transparent && material.blending !== NormalBlending) refusals.add("blending other than normal");
    if (refusals.size !== before) return;
    const mesh = object as Mesh;
    const geometry = mesh.geometry as BufferGeometry;
    const opaque = !material.transparent && material.depthWrite && material.depthTest && material.colorWrite;
    const shaped = kind === "surface" || kind === "line";
    const vertices = Math.min(geometry.drawRange.count, geometry.getAttribute("position")?.count ?? 0);
    items.push({
      kind: ({ sphere: "atoms", cylinder: "bonds", badge: "badges", surface: "surfaces", line: "lines" } as const)[kind as "sphere"],
      material,
      rows: shaped ? null : (material.uniforms.instanceRows.value as DataTexture),
      geometry: shaped ? geometry : null,
      topology: shaped ? ((object as { isLineSegments?: boolean }).isLineSegments ? "line-list" : "triangle-list") : null,
      count: shaped ? vertices : Math.floor(geometry.drawRange.count / ((mesh.userData.corners as number | undefined) ?? 6)),
      // A stacked part is drawn whole in its layer's order: its paint order is stated, not decided by depth.
      culled: !partsWriter && Boolean(batch) && opaque && !batch?.stacked,
      partsWriter,
      mesh,
      modelView: new Matrix4(),
    });
  });
  return refusals.size ? [...refusals].join("; ") : items;
}

const isWithin = (object: Object3D, root: Object3D): boolean => {
  for (let up: Object3D | null = object; up; up = up.parent) if (up === root) return true;
  return false;
};

const ahead = new Vector3();
const idOf = (material: ShaderMaterial): number => (material as unknown as { id: number }).id;
const projectScreen = new Matrix4();

/** three's order (`WebGLRenderer` `painterSortStable`, `reversePainterSortStable`): opaque, then translucent back to front. */
function ordered(items: Found[], camera: Camera): Found[] {
  projectScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const keyed = items.map((item) => {
    let groupOrder = 0;
    for (let up = item.mesh.parent; up; up = up.parent) if ((up as { isGroup?: boolean }).isGroup) { groupOrder = up.renderOrder; break; }
    const geometry = item.mesh.geometry as BufferGeometry;
    if (geometry.boundingSphere === null) geometry.computeBoundingSphere();
    ahead.copy(geometry.boundingSphere?.center ?? ahead.set(0, 0, 0)).applyMatrix4(item.mesh.matrixWorld).applyMatrix4(projectScreen);
    return { item, groupOrder, z: ahead.z };
  });
  const opaque = keyed.filter(({ item }) => !item.material.transparent).sort((a, b) =>
    a.groupOrder - b.groupOrder || a.item.mesh.renderOrder - b.item.mesh.renderOrder || idOf(a.item.material) - idOf(b.item.material) ||
    a.z - b.z || a.item.mesh.id - b.item.mesh.id);
  const translucent = keyed.filter(({ item }) => item.material.transparent).sort((a, b) =>
    a.groupOrder - b.groupOrder || a.item.mesh.renderOrder - b.item.mesh.renderOrder || b.z - a.z || a.item.mesh.id - b.item.mesh.id);
  return [...opaque, ...translucent].map(({ item }) => item);
}

/** Whether `root` holds a points scene (`viewer/points/scene.ts`). */
const holdsPoints = (root: Object3D): boolean => {
  let found = false;
  root.traverseVisible((object) => (found ||= Boolean(object.userData.points)));
  return found;
};

/**
 * `gl` drawing through WebGPU wherever it can, on a canvas over `host`. A `lazy` one (`auto`) asks for a device only
 * once it holds a points scene, and draws everything else with WebGL as a viewer without WebGPU does.
 */
export function withWebGpu(gl: Renderer, host: HTMLElement, lazy = false): Renderer {
  const canvas = window.document.createElement("canvas");
  canvas.dataset.backend = "webgpu";
  Object.assign(canvas.style, { position: "absolute", left: "0", top: "0", width: "100%", height: "100%", pointerEvents: "none", display: "none" });
  let drawer: Drawer | null = null;
  let disposed = false;
  let failed = lazy ? "auto: no points scene" : "starting";
  // Until the device answers, WebGL lays each frame and draws nothing: a frame it drew would upload every row and
  // position texture to the card, where they would stay beside WebGPU's own copies for the life of the page.
  let starting = false;
  /** When the first frame with a points scene's atoms on it was drawn, in the page's milliseconds. */
  let pointsAt: number | null = null;
  let restarts = 0;
  const start = (): void => {
    if (!canvas.parentElement) {
      if (window.getComputedStyle(host).position === "static") host.style.position = "relative";
      host.appendChild(canvas);
    }
    starting = true;
    failed = "starting";
    drawerFor(canvas, () => wrapped.draw()).then(
      (made) => {
        if (disposed) { made?.dispose(); return; }
        drawer = made;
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
  const show = (on: boolean) => (canvas.style.display = on ? "block" : "none");
  /** A points scene is pictured by WebGPU alone: WebGL holds none of its atoms. */
  const refusePoints = (): void => {
    if (!holdsPoints(gl.subject)) return;
    throw new Error(`the points scene is not on the card yet (${lastDrawn.reason || "its columns are being sent"}); take the picture again`);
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
  /**
   * Whether WebGL can draw the subject now. Rows held only on the card are read back first, and the frame is drawn
   * again once they are; with the device gone they cannot be, and the scene is built again.
   */
  const rowsReady = (exact: boolean): boolean => {
    if (!drawer?.holding(aliveRows())) return true;
    if (drawer.error) {
      if (!rebuilding) for (const rebuild of rebuilds) rebuild();
      rebuilding = true;
      return false;
    }
    void drawer.restore().catch(() => undefined).then(() => wrapped.draw(exact));
    return false;
  };
  /** The rows held only on the card given back before WebGL draws an export. */
  const rowsBack = async (): Promise<void> => {
    if (!drawer?.holding(aliveRows())) return;
    if (drawer.error) {
      rowsReady(true);
      throw new Error("the GPU was lost and the scene is being built again; take the picture again");
    }
    await drawer.restore();
  };
  const drawGl = (exact: boolean, reason: string) => {
    if (!rowsReady(exact)) return;
    rebuilding = false;
    show(false);
    lastDrawn = { backend: "webgl", reason, batches: 0 };
    gl.draw(exact);
    glHasDrawn = true;
  };
  /**
   * WebGL's own copies of the subject's textures, uploaded to draw an export, given back once it is drawn while WebGPU
   * draws the frames: WebGPU holds its own, and WebGL uploads them again only for the next export.
   */
  const releaseGl = (): void => {
    if (!drawer || exporting) return;
    gl.subject.traverse((object) => {
      for (const material of [(object as Mesh).material ?? []].flat()) {
        material.userData.releaseRegionTarget?.();
        for (const uniform of Object.values((material as ShaderMaterial).uniforms ?? {})) {
          if ((uniform.value as Texture | null)?.isTexture) (uniform.value as Texture).dispose();
        }
      }
    });
  };
  /** WebGL's frame laid with the subject hidden: camera, matrices and uniforms, and a cleared canvas. */
  const layOnly = (): void => {
    gl.subject.visible = false;
    try {
      gl.draw(true);
    } finally {
      gl.subject.visible = true;
    }
  };

  const wrapped: Renderer = {
    ...gl,
    get canvas() {
      return gl.canvas;
    },
    get drawnWhole() {
      return gl.drawnWhole;
    },
    get camera() {
      return gl.camera;
    },
    // While WebGPU draws, a staged frame is mirrored whole at its swap (`gpu/drawer.ts`): WebGL's copy waits for a frame it draws.
    // WebGPU reads the four frames itself; the pass is WebGL's.
    // A points scene's frames go to WebGPU packed (`points/frames.ts`), never to WebGL, whether or not its device is up yet.
    curvePass: (shape) => ((drawer && !drawer.error) || starting || (lazy && holdsPoints(gl.subject)) ? null : gl.curvePass(shape)),
    sendSlice: (texture, first, count) => (drawer && !drawer.error) || starting || (lazy && holdsPoints(gl.subject)) ? false
      : gl.sendSlice(texture, first, count),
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
        lastDrawn = { backend: "webgl", reason: "starting", batches: 0 };
        return layOnly();
      }
      if (!drawer) return drawGl(exact, failed);
      if (drawer.error) return drawGl(exact, `WebGPU error: ${drawer.error}`);
      const asked = itemsOf(gl.scene, gl.camera);
      if (typeof asked === "string") return drawGl(exact, asked);
      // WebGL lays the frame (camera, matrices, uniforms, each twinned mesh's primitive) and clears its canvas; WebGPU
      // draws it. The subject is hidden whole: a twinned mesh hidden on its own is shown again by the frame's choice of
      // primitive (gl/primitives.ts choose), and WebGL then drew every atom a second time under the WebGPU canvas.
      const outside = asked.map((item) => item.mesh).filter((mesh) => !isWithin(mesh, gl.subject));
      for (const mesh of outside) mesh.visible = false;
      try {
        layOnly();
      } finally {
        for (const mesh of outside) mesh.visible = true;
      }
      // Taken again now this frame has chosen its primitives: a mesh the size rule leaves out whole is not an item.
      const found = itemsOf(gl.scene, gl.camera);
      if (typeof found === "string") return drawGl(exact, found);
      // Large rows mirror in pages off the card; WebGL draws the frame until they are all on it.
      if (!drawer.mirrorsReady(found)) return drawGl(exact, "rows uploading");
      for (const item of found) item.modelView.multiplyMatrices(gl.camera.matrixWorldInverse, item.mesh.matrixWorld);
      laid = {
        items: ordered(found, gl.camera),
        view: {
          projection: gl.camera.projectionMatrix,
          width: gl.canvas.width,
          height: gl.canvas.height,
          cssHeight: gl.camera.userData.cssHeight as number | undefined,
          background: [ground.color.r, ground.color.g, ground.color.b, ground.alpha],
        },
      };
      // With a probe, one frame in four is timed on the card, pass by pass (`lib/present-profile.ts`).
      const present = currentPresent();
      const profiled = probe && !timing && ++profiledFrames % 4 === 0
        ? (made: Timing | null) => {
          if (!made) return;
          addGpu("webgpu", made.ms, present);
          for (const [pass, ms] of Object.entries(made.passes)) addGpu(`webgpu:${pass}`, ms, present);
        }
        : null;
      timed("submit", () => drawer!.draw(laid!.items, laid!.view, !CULLS, timing ?? profiled ?? undefined));
      timing = null;
      if (glHasDrawn) { releaseGl(); glHasDrawn = false; }
      // The groups' rows now live on the card alone.
      drawer.letGo(found.filter((item) => item.mesh.userData.batch || item.mesh.userData.batchOfTwin)
        .flatMap((item) => (item.rows ? [item.rows] : [])), aliveRows());
      show(true);
      lastDrawer = drawer;
      const points = found.some((item) => item.points);
      if (points && !drawer.pointsPending && (pointsAt === null || lastDrawn.pointsPending !== false)) pointsAt = performance.now();
      lastDrawn = { backend: "webgpu", reason: "", batches: found.length,
        ...(points ? { points: true, pointsPending: drawer.pointsPending, pointsAt, restarts, played: drawer.pointsPlayed } : {}),
        drawnAt: performance.now() };
    },
    async snapshot(drawExact?: () => void) {
      drawExact?.();
      // The frame WebGPU draws, copied in the task it was drawn in as WebGL's is: the picture is the screen's, and
      // WebGL never uploads the scene for it.
      if (drawer && !drawer.error) {
        wrapped.draw(true);
        if (lastDrawn.backend === "webgpu" && !lastDrawn.pointsPending) return copyOf(canvas);
      }
      refusePoints();
      await rowsBack();
      exporting += 1;
      try {
        gl.draw(true);
        return await gl.snapshot();
      } finally {
        exporting -= 1;
        releaseGl();
      }
    },
    async tiledPicture(across, down, tileSize, draw) {
      // Laid once with the size rule measured on the whole picture, as WebGL's tiles are, then drawn by WebGPU tile by
      // tile, each copied in the task it was drawn in.
      if (drawer && !drawer.error) {
        gl.pictureHeight(down);
        try {
          draw();
        } finally {
          gl.pictureHeight(null);
        }
        if (lastDrawn.backend === "webgpu" && laid) {
          const output = window.document.createElement("canvas");
          output.width = across;
          output.height = down;
          const painter = output.getContext("2d");
          if (!painter) throw new Error("the browser could not allocate the still's output canvas");
          const { items, view } = laid;
          try {
            for (let top = 0; top < down; top += tileSize) {
              for (let left = 0; left < across; left += tileSize) {
                const tile = { left, top, width: Math.min(tileSize, across - left), height: Math.min(tileSize, down - top) };
                drawer.draw(items, { ...view, width: across, height: down, tile }, true);
                painter.drawImage(canvas, left, top);
              }
            }
          } finally {
            wrapped.draw(true);
          }
          return output;
        }
      }
      refusePoints();
      await rowsBack();
      exporting += 1;
      try {
        return await gl.tiledPicture(across, down, tileSize, draw);
      } finally {
        exporting -= 1;
        releaseGl();
      }
    },
    dispose() {
      disposed = true;
      drawer?.dispose();
      canvas.remove();
      gl.dispose();
    },
  };
  return wrapped;
}
