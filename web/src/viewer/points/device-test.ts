/**
 * The device test (`spec/rendering/device-profile.md`): generated point scenes, no user data, drawn off screen by the
 * WebGPU drawer the viewer uses, each view kind at each tile fill timed at every batch and then every writer, in the
 * interleaved repeated plan of `cost-policy.ts`. The fastest that separates from one tile a workgroup and the direct
 * writer is kept; overlapping costs keep those.
 */
import { Matrix4, OrthographicCamera, PerspectiveCamera, Vector3, type Camera } from "three";
import type { SceneDocument, SiteTable } from "../../types";
import { DEFAULT_SETTINGS } from "../../state/defaults";
import { drawnCells } from "../../lib/cells";
import { drawerFor, type Drawer, type Timing } from "../gpu/drawer";
import { costPolicy, type CostRange } from "./cost-policy";
import { deviceKey, VIEW_KINDS, WRITERS, type DeviceProfile, type Layout, type ProfileEntry, type ViewKind, type Writer } from "./device-profile";
import { pointsScene, type PointsShown } from "./scene";
import { TILE } from "./wgsl";

export const BATCHES = [1, 2, 4, 8, 16, 32, 64] as const;
/** Mean points a tile the generated scenes span: from a sparse disordered box to a dense crystal. */
export const FILLS = [8, 16, 32, 64] as const;
/** Points a generated scene: about a 10 M scene's load, so layouts that tie on a light scene separate as on a real one. */
export const TEST_POINTS = 1 << 23;
/** A generated atom's radius in pixels at its nearest, below `POINT_PX`, so every frame draws points. */
const RADIUS_PX = 0.6;
/** A generic direction to look from, off every axis of the generated lattice. */
const LOOK_FROM = new Vector3(0.62, 0.47, 0.63).normalize();
const FRAME_TIMEOUT_MS = 20_000;

export interface TestStep {
  readonly step: number;
  readonly steps: number;
  readonly view: ViewKind;
  readonly fill: number;
}

export interface TestOptions {
  readonly points?: number;
  readonly fills?: readonly number[];
  readonly views?: readonly ViewKind[];
  /** Device pixels of the frames timed; the window's by default. */
  readonly size?: readonly [number, number];
  readonly onStep?: (step: TestStep) => void;
  readonly signal?: AbortSignal;
}

/** Points on a jittered cubic lattice whose spacing puts `fill` of them in an 8 Å tile; the same for the same arguments. */
export function generatedScene(points: number, fill: number): SceneDocument {
  const across = Math.max(2, Math.round(Math.cbrt(points)));
  const spacing = TILE / Math.cbrt(fill);
  const side = across * spacing;
  const count = across ** 3;
  const cartesian = new Float32Array(3 * count);
  let seed = 0x9e3779b9;
  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let at = 0;
  for (let i = 0; i < across; i += 1) for (let j = 0; j < across; j += 1) for (let k = 0; k < across; k += 1) {
    for (const index of [i, j, k]) cartesian[at++] = (index + 0.25 + 0.5 * random()) * spacing;
  }
  const sites: SiteTable = { count, symbols: ["C"], symbolOf: new Uint8Array(count), cartesian,
    fractional: cartesian.map((value) => value / side) };
  const inverse = 1 / side;
  return {
    version: 10, title: `device test, ${fill} a tile`, sites, guestIndices: [], crossBonds: [], copies: [], cavities: [], guests: [],
    repeat: DEFAULT_SETTINGS.repeat, style: {},
    lattice: { matrix: [[side, 0, 0], [0, side, 0], [0, 0, side]], inverse: [[inverse, 0, 0], [0, inverse, 0], [0, 0, inverse]],
      lengths: [side, side, side], angles: [90, 90, 90], volume: side ** 3 },
  };
}

/** The camera of a fitted view of a box of `side` at `size`, and its smallest pixel in Å at the box's near side. */
function cameraFor(view: ViewKind, side: number, size: readonly [number, number]): { camera: Camera; pixel: number } {
  const centre = new Vector3(side / 2, side / 2, side / 2);
  const reach = side * Math.sqrt(3) / 2;
  const aspect = size[0] / size[1];
  if (view.startsWith("ortho")) {
    const camera = new OrthographicCamera(-reach * aspect, reach * aspect, reach, -reach, 0.1, 4 * reach);
    camera.position.copy(centre).addScaledVector(LOOK_FROM, 2 * reach);
    camera.lookAt(centre);
    camera.updateMatrixWorld();
    return { camera, pixel: 2 * reach / size[1] };
  }
  const fov = 45;
  const distance = reach / Math.sin((fov / 2) * Math.PI / 180);
  const camera = new PerspectiveCamera(fov, aspect, distance - reach * 1.01, distance + reach * 1.01);
  camera.position.copy(centre).addScaledVector(LOOK_FROM, distance);
  camera.lookAt(centre);
  camera.updateMatrixWorld();
  return { camera, pixel: 2 * (distance - reach) * Math.tan((fov / 2) * Math.PI / 180) / size[1] };
}

/** The device's profile, measured now; throws by name where the device cannot be measured. */
export async function testDevice(options: TestOptions = {}): Promise<DeviceProfile> {
  const points = options.points ?? TEST_POINTS;
  const fills = options.fills ?? FILLS;
  const views = options.views ?? VIEW_KINDS;
  const ratio = globalThis.devicePixelRatio ?? 1;
  const size = options.size ?? [Math.max(640, Math.round(innerWidth * ratio)), Math.max(400, Math.round(innerHeight * ratio))] as const;
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });
  if (!globalThis.isSecureContext) throw new Error(`WebGPU is offered only to a secure page, and ${location.origin} is not one: open it at localhost, through an ssh -L forward from another machine`);
  if (!adapter) throw new Error("the device test needs WebGPU, and this browser offers no adapter");
  const device = deviceKey(adapter.info);
  const measured = new Date().toISOString();
  const software = (adapter.info as { isFallbackAdapter?: boolean }).isFallbackAdapter ?? (adapter as { isFallbackAdapter?: boolean }).isFallbackAdapter;
  if (software || !adapter.features.has("timestamp-query")) return { version: 1, device, measured, entries: [] };

  let ready: (() => void) | null = null;
  const canvas = document.createElement("canvas");
  const drawer = await drawerFor(canvas, () => ready?.());
  if (!drawer) throw new Error("the device test could not start a WebGPU device");
  const steps = fills.length * views.length * 4 * (BATCHES.length + WRITERS.length);
  let step = 0;
  const entries: ProfileEntry[] = [];
  try {
    for (const fill of fills) {
      const document = generatedScene(points, fill);
      const side = document.lattice.lengths[0];
      const scene = pointsScene(document, DEFAULT_SETTINGS, drawnCells(document.lattice, DEFAULT_SETTINGS.repeat, DEFAULT_SETTINGS.periodicOpacity));
      try {
        for (const view of views) {
          const { camera, pixel } = cameraFor(view, side, size);
          const radius = RADIUS_PX * pixel;
          const looking = new Vector3().copy(camera.position).sub(new Vector3(side / 2, side / 2, side / 2)).normalize();
          const shown: PointsShown = { source: scene.drawnPoints.source,
            looks: { elements: [{ ...scene.drawnPoints.looks.elements[0], radius }], largest: radius, stickRadius: 0, coverage: false },
            plane: view.endsWith("cut") ? { normal: [looking.x, looking.y, looking.z], offset: looking.dot(new Vector3(side / 2, side / 2, side / 2)) } : null };
          const items = [{ kind: "points" as const, material: scene.materials[0], rows: null, geometry: null, topology: null,
            count: shown.source.points, culled: false, partsWriter: false, points: shown, modelView: new Matrix4().copy(camera.matrixWorldInverse) }];
          const frameView = { projection: camera.projectionMatrix, width: size[0], height: size[1], background: [1, 1, 1, 1] as const };
          const timeOne = async (layout: Layout): Promise<{ ms: number; time: Timing }> => {
            if (options.signal?.aborted) throw new Error("the device test was stopped");
            shown.layout = layout;
            for (;;) {
              const time = await timedDraw(drawer, items, frameView, () => new Promise<void>((resolve) => (ready = resolve)));
              if (time) return { ms: time.passes.points ?? NaN, time };
            }
          };
          const measure = async <T extends number | Writer>(choices: readonly T[], layoutOf: (choice: T) => Layout) => {
            const policy = costPolicy(choices);
            let mean = NaN;
            for (;;) {
              const choice = policy.choose(view, true);
              if (choice.ready) return { winner: choice.value, costs: Object.fromEntries(choice.costs ?? []) as Record<string, CostRange>, mean };
              const layout = layoutOf(choice.value);
              const { ms, time } = await timeOne(layout);
              const laid = time.pointWriter;
              // A view splatted slot by slot has no tile batch to measure: its batch is left at one.
              if (laid?.linear && (choices as readonly unknown[]) === BATCHES) {
                options.onStep?.({ step: (step += 4 * BATCHES.length), steps, view, fill });
                return { winner: 1 as T, costs: {}, mean: laid.tileMean };
              }
              if (!laid || laid.from !== "test" || laid.writer !== layout.writer || laid.tileBatch !== (laid.linear ? 1 : layout.batch)) {
                throw new Error(`the device test asked for ${layout.batch} tiles a workgroup and the ${layout.writer} writer, and its ${view} frame ` +
                  `was drawn with ${laid?.tileBatch} and ${laid?.writer}: the generated atoms were not all drawn as points`);
              }
              mean = laid.tileMean;
              policy.record(choice.trial!, ms);
              options.onStep?.({ step: ++step, steps, view, fill });
            }
          };
          const batches = await measure(BATCHES, (batch) => ({ batch, writer: "direct" }));
          const writers = await measure(WRITERS, (writer) => ({ batch: batches.winner, writer }));
          entries.push({ view, fill: batches.mean, batch: batches.winner, writer: writers.winner, batches: batches.costs, writers: writers.costs });
        }
      } finally {
        scene.dispose();
      }
    }
  } finally {
    drawer.dispose();
  }
  return { version: 1, device, measured, entries };
}

/** One timed frame, or null where the scene was still being put on the card and `whenReady` has been waited for. */
function timedDraw(drawer: Drawer, items: Parameters<Drawer["draw"]>[0], view: Parameters<Drawer["draw"]>[1],
  whenReady: () => Promise<void>): Promise<Timing | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`a device test frame was not timed in ${FRAME_TIMEOUT_MS / 1000} s`)), FRAME_TIMEOUT_MS);
    const waiting = whenReady();
    let pending = false;
    drawer.draw(items, view, false, (time) => {
      if (pending) return;
      clearTimeout(timer);
      resolve(time);
    });
    pending = drawer.pointsPending;
    if (drawer.error) {
      clearTimeout(timer);
      reject(new Error(`the device test's GPU failed: ${drawer.error}`));
    } else if (pending) {
      clearTimeout(timer);
      void waiting.then(() => resolve(null));
    }
  });
}
