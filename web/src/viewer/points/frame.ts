/**
 * The points path on one WebGPU device (`spec/rendering/webgpu.md`, "The points path"): the card each source is put
 * on, the frame's two words a pixel and its lists, and the passes. `gpu/drawer.ts` calls `prepare` before the frame's
 * render pass, `draw` in it with the opaque meshes, and `cover` after them.
 */
import type { Matrix4, ShaderMaterial } from "three";
import { frameRing, type Weighed } from "./frames";
import { HIDDEN_PIXELS } from "../gl/primitives";
import { COVERS } from "../gl/coverage";
import { buildPipelines, cardOf, type BuildPipelines, type PointsCard } from "./build";
import type { PointsShown } from "./scene";
import type { PointsSource } from "./source";
import { BLENDED, sticksOn, type Sticks, type SticksPipelines, sticksPipelines, valuedSticksPipelines } from "./sticks";
import { pointsValues, type PointsValues, type SiteLooks } from "./values";
import { valuedDraws, valuedPasses } from "./wgsl-values";
import { COUNTER_BYTES, DISPATCH_AT, FRAME_DRAWS, FRAME_PASSES, PERSPECTIVE_PASSES, LOCAL_PASSES, PERSPECTIVE_LOCAL_PASSES, QUADS_AT } from "./wgsl-frame";
import { MOST_ELEMENTS, POINTS_BYTES, TILE } from "./wgsl";
import { pixelRegime, type PixelRegime } from "./pixel-regime";
import { kernelMode, linearChunk, requestedTileBatch, wordWriter } from "./kernels";
import type { PointStamps } from "../gpu/pass-timing";
import { tileBatchFor } from "./workgroups";
import { deviceKey, layoutFor, profileOf, type ViewKind, type Writer } from "./device-profile";
import { perspectivePoints } from "./perspective-regime";
import { occluderPass } from "./occlude";

/** The largest radius, in device pixels, an atom is drawn at as a point; a larger one is a quad. */
export const POINT_PX = 1.25;

/**
 * The largest tile, in device pixels a side, a still of a points scene is drawn in (`Viewport.tsx`'s screenshot,
 * `gpu/backend.ts` `tiledPicture`). At an export's density every atom of the view may be a quad and every bond a stick:
 * on S4 zoomed in, a 2000 × 1240 still drawn whole listed millions of each in one draw, and SwiftShader's GPU process
 * grew in proportion until the page crashed. A tile's frustum lists the tiles of atoms it meets, so a
 * draw holds about its share of them, and the frame's own buffers (four samples of colour and depth, two words a
 * pixel) are 10 MB a tile whatever the still's size.
 */
export const POINTS_TILE = 512;

/** One frame's points: what is drawn, how, and where its uniforms are. */
export interface PointsFrame {
  readonly shown: PointsShown;
  /** The scene's material: its uniforms name the position frames a played run is drawn from, and their weights. */
  readonly material: ShaderMaterial;
  readonly projection: Matrix4;
  readonly modelView: Matrix4;
  /** The picture's size, and the tile of it drawn (the whole picture when there is no tile). */
  readonly size: readonly [number, number];
  readonly tile: { readonly left: number; readonly top: number; readonly width: number; readonly height: number };
  readonly frame: GPUBuffer;
  readonly group: GPUBuffer;
  readonly groupOffset: number;
  readonly groupSize: number;
  readonly depthFormat: GPUTextureFormat;
  /** What a layer's values make of the atoms, or null for none. */
  readonly looks: SiteLooks | null;
}

/** How the last frame's points were laid, and from where: the device test, a boot request, the profile or neither. */
export interface PointMeasurement {
  readonly writer: Writer;
  readonly tileBatch: number;
  /** Slots a workgroup splatted in order, or 0 where workgroups took batches of tiles. */
  readonly linear: number;
  readonly tileMean: number;
  readonly key: ViewKind;
  readonly from: "test" | "requested" | "profile" | "default";
  /** Kept for the benches, which wait for a layout to be chosen: a profile is chosen before the first frame. */
  readonly ready: true;
}

export interface PointsDrawer {
  /** The card `source` is on, or null while it is put there (`onReady` is called when it is). */
  cardFor(source: PointsSource): PointsCard | null;
  /** The frame's passes before its render pass; false where the source is not on the card yet and nothing is drawn. */
  prepare(encoder: GPUCommandEncoder, frame: PointsFrame, stamps?: GPUComputePassTimestampWrites, detail?: PointStamps): boolean;
  draw(pass: GPURenderPassEncoder, frame: PointsFrame): void;
  cover(pass: GPURenderPassEncoder, frame: PointsFrame): void;
  /** The atoms and sticks a layer lets light through, blended over everything solid. */
  seeThrough(pass: GPURenderPassEncoder, frame: PointsFrame): void;
  /** Every card but those of `sources` given up. */
  keepOnly(sources: ReadonlySet<PointsSource>): void;
  /** What the last prepared frame counted: tiles, quads and sticks listed; read with a timed frame. */
  readonly counters: GPUBuffer;
  readonly measurement: PointMeasurement | null;
  /** Of a played run, the last frame's frames: whether it was drawn from them, and why not where it was not. */
  readonly played: { moving: boolean; waiting: string | null; sent: number };
  held(): Record<string, number>;
  dispose(): void;
}

/** The points path on `device`, drawing into targets of `format` at `samples` samples a pixel. */
export async function pointsDrawerFor(device: GPUDevice, format: GPUTextureFormat, samples: number,
  moduleOf: (code: string) => Promise<GPUShaderModule>, onReady: () => void): Promise<PointsDrawer> {
  const U = GPUBufferUsage;
  const C = GPUShaderStage.COMPUTE, V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
  const VF = V | F;
  const layoutOf = (entries: [number, GPUBufferBindingType, boolean?][]) => device.createBindGroupLayout({
    entries: entries.map(([visibility, type, dynamic], binding) => ({ binding, visibility, buffer: { type, hasDynamicOffset: Boolean(dynamic) } })),
  });
  // Eight storage buffers at most: positions, elements, tiles, counters, the tile and quad lists, the pixels, the
  // played run's frames and its motion map.
  const computeLayout = layoutOf([[C, "uniform"], [C, "uniform", true], [C, "uniform"], [C, "read-only-storage"], [C, "read-only-storage"],
    [C, "read-only-storage"], [C, "storage"], [C, "storage"], [C, "storage"], [C, "read-only-storage"], [C, "read-only-storage"]]);
  const drawLayout = layoutOf([[VF, "uniform"], [VF, "uniform", true], [VF, "uniform"], [VF, "read-only-storage"], [VF, "read-only-storage"],
    [F, "read-only-storage"], [V, "read-only-storage"], [VF, "read-only-storage"], [VF, "read-only-storage"]]);
  const [passes, perspectivePasses, draws, build, sticks, occluders] = await Promise.all([moduleOf(FRAME_PASSES), moduleOf(PERSPECTIVE_PASSES), moduleOf(FRAME_DRAWS), buildPipelines(device, moduleOf),
    sticksPipelines(device, moduleOf), occluderPass(device, moduleOf)]);
  const localEnabled = wordWriter === "auto" || wordWriter === "local";
  const [localPasses, perspectiveLocalPasses] = await Promise.all([
    localEnabled ? moduleOf(LOCAL_PASSES) : null, localEnabled ? moduleOf(PERSPECTIVE_LOCAL_PASSES) : null]);
  const computeLayoutOf = device.createPipelineLayout({ bindGroupLayouts: [computeLayout] });
  const computeOf = (entryPoint: string, constants?: Record<string, number>, module = passes) => device.createComputePipeline({
    layout: computeLayoutOf, compute: { module, entryPoint, constants } });
  const args = computeOf("args"), drawArgs = computeOf("drawArgs"), occlusionArgs = computeOf("occlusionArgs");
  const argumentsFor = new Map<number, GPUComputePipeline>([[1, args]]);
  const classifiers = new Map<string, GPUComputePipeline>();
  const modes = new Map<string, { classify: GPUComputePipeline; splat: GPUComputePipeline; claim: GPUComputePipeline | null; quadsOnly: boolean; splatsOnly: boolean }>();
  let values: PointsValues | null = null, valuedSticks: SticksPipelines | null = null;
  /** The splat and, for a layer's values, the splat again that says which atom laid each word. */
  const splatsOf = (constants: Record<string, number>, perspective: boolean, plain: GPUShaderModule, looks: GPUBindGroupLayout | null) => {
    if (!looks) return { splat: computeOf("splat", constants, plain), claim: null };
    const code = constants.WORD_WRITER === 2 ? (perspective ? PERSPECTIVE_LOCAL_PASSES : LOCAL_PASSES) : perspective ? PERSPECTIVE_PASSES : FRAME_PASSES;
    const layout = device.createPipelineLayout({ bindGroupLayouts: [computeLayout, looks] }), module = values!.module(code, valuedPasses);
    const over = (claiming: number) => device.createComputePipeline({ layout, compute: { module, entryPoint: "splat", constants: { ...constants, CLAIMING: claiming } } });
    return { splat: over(0), claim: over(1) };
  };
  const kernelsFor = (frame: PointsFrame, moving: boolean, writer: "direct" | "guarded" | "local", regime: PixelRegime, tileBatch: number, chunk: number) => {
    const mode = kernelMode(frame.projection.elements, moving, regime, writer, tileBatch, chunk), key = `${mode.key} ${Boolean(frame.looks)}`;
    let kernels = modes.get(key);
    if (!kernels) {
      const perspective = !mode.constants.ORTHOGRAPHIC;
      const baseModule = perspective ? perspectivePasses : passes;
      const classifyKey = `${Number(perspective)}:${Number(moving)}`;
      let classify = classifiers.get(classifyKey);
      if (!classify) {
        classify = computeOf("classify", { ...mode.constants, WORD_WRITER: 0, WORD_STATS: 0 }, baseModule);
        classifiers.set(classifyKey, classify);
      }
      const module = mode.constants.WORD_WRITER === 2 ? (perspective ? perspectiveLocalPasses : localPasses) as GPUShaderModule
        : baseModule;
      kernels = { classify, ...splatsOf(mode.constants, perspective, module, frame.looks && values!.layout),
        quadsOnly: Boolean(mode.constants.QUADS_ONLY), splatsOnly: Boolean(mode.constants.SPLATS_ONLY) };
      modes.set(key, kernels);
    }
    return kernels;
  };
  const drawPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [drawLayout] });
  const renders = new Map<string, GPURenderPipeline>();
  const renderOf = (vertex: string, fragment: string, depthFormat: GPUTextureFormat, blended: boolean, strip: boolean, looks: GPUBindGroupLayout | null = null, seeThrough = false): GPURenderPipeline => {
    const key = `${vertex} ${fragment} ${depthFormat} ${looks !== null} ${seeThrough}`, module = looks ? values!.module(FRAME_DRAWS, valuedDraws) : draws;
    let made = renders.get(key);
    if (!made) {
      made = device.createRenderPipeline({
        layout: looks ? device.createPipelineLayout({ bindGroupLayouts: [drawLayout, looks] }) : drawPipelineLayout,
        vertex: { module, entryPoint: vertex, constants: seeThrough ? { SEE_THROUGH: 1 } : {} },
        fragment: { module, entryPoint: fragment, targets: [{ format, blend: blended ? BLENDED : undefined }] },
        primitive: { topology: strip ? "triangle-strip" : "triangle-list" },
        depthStencil: { format: depthFormat, depthWriteEnabled: !seeThrough, depthCompare: "less-equal" },
        multisample: { count: samples },
      });
      renders.set(key, made);
    }
    return made;
  };

  const uniforms = device.createBuffer({ size: POINTS_BYTES, usage: U.UNIFORM | U.COPY_DST });
  const counters = device.createBuffer({ size: COUNTER_BYTES, usage: U.STORAGE | U.INDIRECT | U.COPY_SRC | U.COPY_DST });
  // The splat's dispatch, copied out of the counters: a buffer written in a dispatch cannot also be its indirect arguments.
  const dispatch = device.createBuffer({ size: 16, usage: U.INDIRECT | U.COPY_DST });
  const cards = new Map<PointsSource, { card: PointsCard | null; failed: string | null; lists: GPUBuffer | null; sticks: Sticks | null }>();
  const machine = deviceKey(device.adapterInfo);
  let measurement: PointMeasurement | null = null;
  let pixels: GPUBuffer | null = null;
  const ring = frameRing(device);
  /** A buffer bound where a still scene has no motion map. */
  const noMotion = device.createBuffer({ size: 16, usage: U.STORAGE });
  let played: PointsDrawer["played"] = { moving: false, waiting: null, sent: 0 };

  const entryFor = (source: PointsSource) => {
    let entry = cards.get(source);
    if (!entry) {
      const made = { card: null as PointsCard | null, failed: null as string | null, lists: null as GPUBuffer | null, sticks: null as Sticks | null };
      cards.set(source, (entry = made));
      void cardOf(device, source, build as BuildPipelines).then((card) => {
        if (cards.get(source) !== made) return card.destroy();
        made.card = card;
        // The tiles listed, then the atoms listed for quads (`quadBase` on).
        made.lists = device.createBuffer({ size: Math.max(16, (quadBaseOf(card) + source.points) * 4), usage: U.STORAGE });
        onReady();
      }, (error) => {
        made.failed = String(error);
      });
    }
    return entry;
  };

  /** The `Points` words of one frame. */
  const writePoints = (frame: PointsFrame, card: PointsCard, sticksDrawn: boolean, weighed: Weighed): void => {
    const data = new ArrayBuffer(POINTS_BYTES);
    const floats = new Float32Array(data);
    const words = new Uint32Array(data);
    const { looks, plane } = frame.shown, largest = looks.largest * (frame.looks?.reach.largest ?? 1);
    looks.elements.slice(0, MOST_ELEMENTS).forEach((element, at) => floats.set([...element.colour, element.radius], 4 * at));
    floats.set([...card.lower, TILE], 64);
    words.set([...card.across, card.tileCount], 68);
    floats.set(frustumPlanes(frame), 72);
    if (plane) floats.set([...plane.normal, plane.offset], 96);
    words.set([plane ? 1 : 0, card.source.points, COVERS && looks.coverage ? 1 : 0, sticksDrawn ? 1 : 0], 100);
    const m = frame.modelView.elements;
    const scale = Math.max(Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10]));
    floats.set([POINT_PX, HIDDEN_PIXELS, HIDDEN_PIXELS, largest, looks.stickRadius, 0, frame.projection.elements[15] > 0.5 ? 1 : 0, scale], 104);
    floats.set(weighed.weights, 112);
    words.set(weighed.frameAt, 116);
    words.set(weighed.tilesAt, 120);
    words.set([weighed.moving ? 1 : 0, quadBaseOf(card)], 124);
    device.queue.writeBuffer(uniforms, 0, data);
  };

  /** Two words a pixel, and for a layer's values whose each is after them. */
  const pixelsFor = (width: number, height: number, owned: boolean): GPUBuffer => {
    const bytes = Math.max(16, width * height * (owned ? 16 : 8));
    if (!pixels || pixels.size !== bytes) {
      pixels?.destroy();
      pixels = device.createBuffer({ size: bytes, usage: U.STORAGE | U.COPY_DST });
    }
    return pixels;
  };
  const group = (frame: PointsFrame, layout: GPUBindGroupLayout, buffers: GPUBuffer[]) => device.createBindGroup({
    layout, entries: [frame.frame, frame.group, uniforms, ...buffers].map((buffer, binding) =>
      ({ binding, resource: binding === 1 ? { buffer, size: frame.groupSize } : { buffer } })),
  });
  const sticksPipelinesFor = (frame: PointsFrame): SticksPipelines => (frame.looks ? (valuedSticks ??= valuedSticksPipelines(device, values!.layout)) : sticks);
  /** Whether a stick of the scene's radius can be over the size rule anywhere in this frame. */
  const sticksShow = (frame: PointsFrame): boolean => {
    const P = frame.projection.elements;
    const onePixel = Math.max(2 / frame.size[0] / P[0], 2 / frame.size[1] / P[5]);
    if (P[15] > 0.5) return frame.shown.looks.stickRadius >= HIDDEN_PIXELS * onePixel;
    const near = P[14] / (P[10] - 1);
    return frame.shown.looks.stickRadius >= HIDDEN_PIXELS * onePixel * Math.max(near, 1e-3);
  };
  const keepOnly = (sources: ReadonlySet<PointsSource>): void => {
    for (const [source, entry] of cards) {
      if (sources.has(source)) continue;
      entry.card?.destroy();
      entry.lists?.destroy();
      entry.sticks?.destroy();
      if (prepared?.entry === entry) prepared = null;
      cards.delete(source);
    }
  };
  /** What the last `prepare` drew from, for `draw` and `cover`. */
  let prepared: { entry: ReturnType<typeof entryFor>; sticks: boolean; motion: GPUBuffer[]; quadsOnly: boolean; splatsOnly: boolean; looks: GPUBindGroup | null } | null = null;

  /** The frames a played run is drawn from and the motion map, after the frame's own buffers. */
  const motionOf = (card: PointsCard): GPUBuffer[] => [ring.buffer, card.motion ?? noMotion];
  return {
    counters,
    get measurement() { return measurement; },
    get played() {
      return played;
    },
    cardFor(source) {
      return entryFor(source).card;
    },
    prepare(encoder, frame, stamps, detail) {
      prepared = null;
      measurement = null;
      const entry = entryFor(frame.shown.source);
      if (entry.failed) throw new Error(`cavitas: the points could not be put on the card: ${entry.failed}`);
      const card = entry.card;
      if (!card || !entry.lists) return false;
      if (frame.looks) values ??= pointsValues(device);
      const looks = frame.looks ? values!.lay(encoder, card, frame.looks) : null, looksLayout = looks && values!.layout;
      const reach = frame.looks?.reach, elements = reach ? frame.shown.looks.elements.flatMap(({ radius }) => [{ radius: radius * reach.smallest }, { radius: radius * reach.largest }]) : frame.shown.looks.elements;
      const showSticks = frame.shown.looks.stickRadius > 0 && sticksShow(frame);
      if (showSticks && !entry.sticks) entry.sticks = sticksOn(device, card);
      const weighed: Weighed = card.motion ? ring.weigh(frame.material) : { moving: false, weights: [0, 1, 0, 0], frameAt: [0, 0, 0, 0],
        tilesAt: [0, 0, 0, 0], waiting: null };
      played = { moving: weighed.moving, waiting: weighed.waiting, sent: ring.sent };
      const cut = Boolean(frame.shown.plane);
      let regime = pixelRegime(frame.projection.elements, frame.size, elements, POINT_PX);
      if (!weighed.moving && regime === "mixed" && perspectivePoints(frame.projection.elements, frame.size,
        frame.modelView.elements, frame.shown.source, elements, POINT_PX)) regime = "points";
      // A layout regroups the same work: the device test's own, a boot request, the device profile, or one tile a
      // workgroup on a cut and the occupancy's batch elsewhere (`spec/rendering/device-profile.md`).
      const view: ViewKind = `${frame.projection.elements[15] > 0.5 ? "ortho" : "perspective"}:${cut ? "cut" : "whole"}`;
      const forced = frame.shown.layout;
      const profiled = forced ? null : layoutFor(profileOf(machine), view, card.occupancy.mean);
      const askedBatch = requestedTileBatch !== "auto" ? requestedTileBatch : null;
      // A static frame with no cut whose whole box stands in view: every atom passes its frustum test, so the slots are
      // splatted in order, a chunk a workgroup, and the tile batch does not apply.
      const chunk = linearChunk && regime === "points" && !cut && !weighed.moving && boxInView(frame, card.source) ? linearChunk : 0;
      const tileBatch = chunk ? 1 : tileBatchFor(card.occupancy.mean, regime === "points", forced?.batch ?? askedBatch ?? profiled?.batch ?? (cut ? "auto" : 1));
      const writer: Writer = forced?.writer ?? (wordWriter !== "auto" ? wordWriter : profiled?.writer ?? "direct");
      let dispatchArgs = argumentsFor.get(tileBatch);
      if (!dispatchArgs) {
        dispatchArgs = computeOf("args", { TILES_PER_GROUP: tileBatch });
        argumentsFor.set(tileBatch, dispatchArgs);
      }
      measurement = { writer, tileBatch, linear: chunk, tileMean: card.occupancy.mean, key: view, ready: true,
        from: forced ? "test" : askedBatch !== null || wordWriter !== "auto" ? "requested" : profiled ? "profile" : "default" };
      const { classify, splat, claim, quadsOnly, splatsOnly } = kernelsFor(frame, weighed.moving, writer, regime, tileBatch, chunk);
      writePoints(frame, card, showSticks, weighed);
      const target = pixelsFor(frame.tile.width, frame.tile.height, looks !== null);
      // A timed points interval includes its native clears, which precede the first dispatch.
      if (stamps && stamps.beginningOfPassWriteIndex !== undefined) encoder.beginComputePass({ label: "cavitas-points-clear-timing", timestampWrites: {
        querySet: stamps.querySet, beginningOfPassWriteIndex: stamps.beginningOfPassWriteIndex } }).end();
      if (!quadsOnly) encoder.clearBuffer(target);
      encoder.clearBuffer(counters);
      const motion = motionOf(card);
      const bound = group(frame, computeLayout, [card.pos, card.el, card.tiles, counters, entry.lists, target, ...motion]);
      const listing = encoder.beginComputePass({ timestampWrites: detail?.classify });
      listing.setBindGroup(0, bound, [frame.groupOffset]);
      listing.setPipeline(classify);
      const tileGroups = Math.ceil(card.tileCount / 64);
      listing.dispatchWorkgroups(Math.min(tileGroups, 65535), Math.ceil(tileGroups / 65535));
      listing.setPipeline(dispatchArgs);
      listing.dispatchWorkgroups(1);
      listing.end();
      encoder.copyBufferToBuffer(counters, DISPATCH_AT, dispatch, 0, 16);
      let pass = encoder.beginComputePass({ timestampWrites: detail?.splat ?? (stamps && stamps.endOfPassWriteIndex !== undefined
        ? { querySet: stamps.querySet, endOfPassWriteIndex: stamps.endOfPassWriteIndex } : undefined) });
      pass.setBindGroup(0, bound, [frame.groupOffset]);
      if (looks) pass.setBindGroup(1, looks);
      for (const kernel of claim && !quadsOnly ? [splat, claim] : [splat]) {
        pass.setPipeline(kernel);
        if (chunk) {
          const groups = Math.ceil(card.source.points / chunk);
          pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
        } else pass.dispatchWorkgroupsIndirect(dispatch, 0);
      }
      if (detail && stamps) {
        pass.end();
        pass = encoder.beginComputePass({ timestampWrites: { querySet: stamps.querySet,
          beginningOfPassWriteIndex: detail.sticks.beginningOfPassWriteIndex, endOfPassWriteIndex: stamps.endOfPassWriteIndex } });
        pass.setBindGroup(0, bound, [frame.groupOffset]);
        if (looks) pass.setBindGroup(1, looks);
      }
      const bind = (layout: GPUBindGroupLayout, buffers: GPUBuffer[], after: GPUBuffer[] = []) => group(frame, layout, [...buffers, ...motion, ...after]);
      // Atoms drawn as quads hide what is behind them: those listed mark the quads behind them, and the sticks behind them
      // are left out as they are listed, before anything is drawn.
      // In the same pass, so the hiding work adds no pass boundary and no clear of its own.
      const occluding = !splatsOnly;
      if (occluding) {
        pass.setBindGroup(0, bound, [frame.groupOffset]);
        pass.setPipeline(occlusionArgs);
        pass.dispatchWorkgroups(1);
        occluders.fit(frame.tile);
        occluders.run(pass, { frame: frame.frame, group: frame.group, groupOffset: frame.groupOffset, groupSize: frame.groupSize, uniforms,
          pos: card.pos, el: card.el, lists: entry.lists, counters, frames: motion[0], motion: motion[1] }, card.source.points, looksLayout ?? undefined);
      }
      if (showSticks && entry.sticks) entry.sticks.list(pass, bind, frame.groupOffset, counters, { near: occluders.near, grid: occluders.grid, built: occluding }, sticksPipelinesFor(frame));
      pass.setBindGroup(0, bound, [frame.groupOffset]);
      pass.setPipeline(drawArgs);
      pass.dispatchWorkgroups(1);
      pass.end();
      prepared = { entry, sticks: showSticks, motion, quadsOnly, splatsOnly, looks };
      return true;
    },
    draw(pass, frame) {
      if (!prepared?.entry.card || !pixels) return;
      const { card, lists } = prepared.entry;
      const bound = group(frame, drawLayout, [card.pos, card.el, pixels, lists as GPUBuffer, ...prepared.motion]);
      const looks = prepared.looks && values!.layout;
      pass.setBindGroup(0, bound, [frame.groupOffset]);
      if (prepared.looks) pass.setBindGroup(1, prepared.looks);
      if (!prepared.quadsOnly) {
        pass.setPipeline(renderOf("frameVertex", "resolveFragment", frame.depthFormat, false, false, looks));
        pass.draw(3);
      }
      if (!prepared.splatsOnly) {
        pass.setPipeline(renderOf("atomVertex", "atomFragment", frame.depthFormat, false, true, looks));
        pass.drawIndirect(counters, QUADS_AT);
      }
      if (prepared.sticks && prepared.entry.sticks) {
        const motion = prepared.motion;
        prepared.entry.sticks.draw(pass, (layout, buffers, after = []) => group(frame, layout, [...buffers, ...motion, ...after]), frame.groupOffset,
          counters, frame.depthFormat, format, samples, { near: occluders.near, grid: occluders.grid, built: !prepared.splatsOnly }, sticksPipelinesFor(frame));
      }
    },
    cover(pass, frame) {
      if (!prepared?.entry.card || prepared.quadsOnly || !pixels || !(COVERS && frame.shown.looks.coverage)) return;
      const { card, lists } = prepared.entry;
      pass.setBindGroup(0, group(frame, drawLayout, [card.pos, card.el, pixels, lists as GPUBuffer, ...prepared.motion]), [frame.groupOffset]);
      if (prepared.looks) pass.setBindGroup(1, prepared.looks);
      pass.setPipeline(renderOf("frameVertex", "coverFragment", frame.depthFormat, true, false, prepared.looks && values!.layout));
      pass.draw(3);
    },
    seeThrough(pass, frame) {
      if (!prepared?.entry.card || !prepared.looks || !frame.looks?.reach.fades || !pixels) return;
      const { entry: { card, lists, sticks: ends }, motion } = prepared;
      pass.setBindGroup(0, group(frame, drawLayout, [card.pos, card.el, pixels, lists as GPUBuffer, ...motion]), [frame.groupOffset]);
      pass.setBindGroup(1, prepared.looks);
      pass.setPipeline(renderOf("atomVertex", "atomFragment", frame.depthFormat, true, true, values!.layout, true));
      pass.draw(4, card.source.points);
      if (prepared.sticks && ends) ends.draw(pass, (layout, buffers, after = []) => group(frame, layout, [...buffers, ...motion, ...after]), frame.groupOffset, counters, frame.depthFormat, format, samples,
        { near: occluders.near, grid: occluders.grid, built: !prepared.splatsOnly }, sticksPipelinesFor(frame), true);
    },
    keepOnly,
    held() {
      const bytes: Record<string, number> = {};
      for (const entry of cards.values()) {
        if (entry.card) bytes.points = (bytes.points ?? 0) + entry.card.bytes;
        bytes.pointFrame = (bytes.pointFrame ?? 0) + (entry.lists?.size ?? 0);
        if (entry.sticks) bytes.sticks = (bytes.sticks ?? 0) + entry.sticks.bytes;
      }
      if (pixels) bytes.pointFrame = (bytes.pointFrame ?? 0) + pixels.size + counters.size + uniforms.size;
      if (ring.bytes) bytes.pointFrames = ring.bytes;
      if (values?.bytes) bytes.pointValues = values.bytes;
      if (occluders.bytes) bytes.occluders = occluders.bytes;
      return bytes;
    },
    dispose() {
      measurement = null; prepared = null;
      keepOnly(new Set());
      pixels?.destroy();
      for (const buffer of [uniforms, counters, dispatch, noMotion]) buffer.destroy();
      ring.destroy();
      values?.destroy();
      occluders.destroy();
      modes.clear();
      classifiers.clear();
      argumentsFor.clear();
    },
  };
}

/** Where the quads' list starts in a card's lists: after its tiles', on a 64-word boundary. */
const quadBaseOf = (card: PointsCard): number => Math.ceil(card.tileCount / 64) * 64;

/** The six planes of the frustum, or of the tile of the picture drawn, in view space, each normalised, inside >= 0. */
export function frustumPlanes({ projection, size, tile }: Pick<PointsFrame, "projection" | "size" | "tile">): number[] {
  const e = projection.elements;
  const row = (r: number) => [e[r], e[4 + r], e[8 + r], e[12 + r]];
  const [x, y, z, w] = [row(0), row(1), row(2), row(3)];
  const left = (2 * tile.left) / size[0] - 1;
  const right = (2 * (tile.left + tile.width)) / size[0] - 1;
  const top = 1 - (2 * tile.top) / size[1];
  const bottom = 1 - (2 * (tile.top + tile.height)) / size[1];
  const planes = [
    x.map((value, at) => value - left * w[at]),
    w.map((value, at) => right * value - x[at]),
    y.map((value, at) => value - bottom * w[at]),
    w.map((value, at) => top * value - y[at]),
    z.map((value, at) => value + w[at]),
    w.map((value, at) => value - z[at]),
  ];
  return planes.flatMap((plane) => {
    const length = Math.hypot(plane[0], plane[1], plane[2]) || 1;
    return plane.map((value) => value / length);
  });
}

/**
 * Whether every point of `source` stands inside all six planes of the frame (or its tile), so that no atom's frustum
 * test, which keeps an atom whose centre is less than its radius outside, can fail. A plane's distance is affine, so its
 * least over the box is at a corner; in double precision, with a margin for the card's single precision.
 */
export function boxInView(frame: Pick<PointsFrame, "projection" | "size" | "tile" | "modelView">, source: Pick<PointsSource, "lower" | "upper">): boolean {
  const planes = frustumPlanes(frame);
  const m = frame.modelView.elements;
  if (![...source.lower, ...source.upper].every(Number.isFinite)) return false;
  let magnitude = 0;
  const corners: number[][] = [];
  for (let corner = 0; corner < 8; corner += 1) {
    const p = [0, 1, 2].map((axis) => ((corner >> axis) & 1 ? source.upper : source.lower)[axis]);
    const view = [0, 1, 2].map((row) => m[row] * p[0] + m[4 + row] * p[1] + m[8 + row] * p[2] + m[12 + row]);
    magnitude = Math.max(magnitude, ...p.map(Math.abs), ...view.map(Math.abs));
    corners.push(view);
  }
  for (let plane = 0; plane < 6; plane += 1) magnitude = Math.max(magnitude, Math.abs(planes[4 * plane + 3]));
  const margin = 1e-4 * (magnitude + 1);
  return corners.every((view) => [0, 1, 2, 3, 4, 5].every((plane) =>
    planes[4 * plane] * view[0] + planes[4 * plane + 1] * view[1] + planes[4 * plane + 2] * view[2] + planes[4 * plane + 3] >= margin));
}
