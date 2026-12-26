

import { once } from "../../lib/once";
import { ARROW } from "./shader-arrow";
import { markerPair } from "./marker-pair";
import { COVERAGE } from "./coverage";
import { SPLAT_PIXELS, splatterFor } from "./splat";
import { pointsDrawerFor, type PointsDrawer } from "../points/frame";
import { openDevice } from "./shared-device";
import { overhangOf } from "./tile-viewport";

import { BADGE, CULL, PYRAMID, PYRAMID_SINGLE, SHAPE, SURFACE, sphereShader, stickShader } from "./shaders";
import { Item, STENCIL_FUNCTIONS, STENCIL_OPERATIONS, DEPTH_FUNCTIONS, DrawerContext } from "./drawer-context";
export async function drawerSetup(ctx: DrawerContext) {

  const opened = await openDevice();

  if (!opened) return null;

  const { adapter, device } = opened;

  const stamped = adapter.features.has("timestamp-query");

  // A stencil beside the depth, for the guests' and parts' edges; float depth where the card offers it with one.
  const exactStencil = adapter.features.has("depth32float-stencil8");

  const STENCILLED: GPUTextureFormat = exactStencil ? "depth32float-stencil8" : "depth24plus-stencil8";

  /** The depth target a frame needs: with a stencil only when a mesh in it marks or cuts one, as it costs twice the bytes. */
  const depthFormatOf = (items: readonly Item[]): GPUTextureFormat =>
    items.some((item) => item.material.stencilWrite) ? STENCILLED : "depth32float";

  const pairListed = adapter.limits.maxStorageBuffersPerShaderStage >= 9;

  let error: string | null = null;

  const uncaptured = (event: Event): void => {
    error ??= (event as GPUUncapturedErrorEvent).error.message;
  };

  device.addEventListener("uncapturederror", uncaptured);

  void device.lost.then((info) => { error ??= `device lost: ${info.reason} ${info.message}`; ctx.redraw(); });

  const overhanging = overhangOf(device).catch(() => 0);

  const context = ctx.canvas.getContext("webgpu");

  if (!context) {
    device.removeEventListener("uncapturederror", uncaptured);
    opened.release();
    return null;
  }

  const format = navigator.gpu.getPreferredCanvasFormat();

  context.configure({ device, format, alphaMode: "premultiplied" });

  const U = GPUBufferUsage;

  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;

  const V = GPUShaderStage.VERTEX;

  const C = GPUShaderStage.COMPUTE;

  const uniform = { buffer: { type: "uniform" as const } };

  const grouped = { buffer: { type: "uniform" as const, hasDynamicOffset: true } };

  const read = { buffer: { type: "read-only-storage" as const } };

  const write = { buffer: { type: "storage" as const } };

  const layoutOf = (entries: [number, object][]) =>
    device.createBindGroupLayout({ entries: entries.map(([visibility, kind], binding) => ({ binding, visibility, ...kind })) });

  const F = GPUShaderStage.FRAGMENT;

  const drawLayout = layoutOf([[VF, uniform], [VF, grouped], [V, read], [V, read], [V, read], [F, read], [F, { texture: { sampleType: "depth" } }],
    [V, read], [V, read], [V, read], [V, read]]);

  const shapeLayout = layoutOf([[C, uniform], [C, grouped], [C, read], [C, read], [C, read], [C, read], [C, read], [C, write], [C, uniform], [C, write]]);

  const cullLayout = layoutOf([[C, uniform], [C, grouped], [C, read], [C, read], [C, read], [C, write], [C, write], [C, write], [C, write], [C, uniform], [C, uniform],
    [C, read]]);

  const surfaceLayout = layoutOf([[VF, uniform], [VF, grouped], [V, read], [V, read], [V, read], [V, read], [V, read], [V, read]]);

  const badgeLayout = layoutOf([[VF, uniform], [VF, grouped], [V, read], [V, read], [V, read], [V, read], [V, read],
    [GPUShaderStage.FRAGMENT, { texture: { sampleType: "float" } }], [GPUShaderStage.FRAGMENT, { sampler: { type: "filtering" } }]]);

  // An arrow reads its atom's row, the positions and its site's vector (gpu/shader-arrow.ts).
  const arrowLayout = layoutOf([[VF, uniform], [VF, grouped], [V, read], [V, read], [V, read], [V, read], [V, read], [V, read]]);

  // A marker pair: the border's group, rows and shapes, then the fill's (gpu/marker-pair.ts).
  const pairLayout = layoutOf([[VF, uniform], [VF, grouped], [V, read], [V, read], [VF, grouped], [V, read], [V, read],
    [V, read], [V, read], [V, read], [V, read], ...(pairListed ? [[V, read] as [number, object]] : [])]);

  // The coverage pass (gpu/coverage.ts): its rows, its list, the positions.
  const coverLayout = layoutOf([[VF, uniform], [VF, grouped], [V, read], [V, read], [V, read], [V, read], [V, read], [V, read]]);

  const pyramidLayout = layoutOf([[C, uniform], [C, write], [C, uniform], [C, { texture: { sampleType: "depth", multisampled: true } }]]);

  // The same over a one-sample depth: a frame the governor draws smaller is culled too.
  const pyramidLayoutSingle = layoutOf([[C, uniform], [C, write], [C, uniform], [C, { texture: { sampleType: "depth" } }]]);

  const moduleOf = async (code: string): Promise<GPUShaderModule> => {
    const module = device.createShaderModule({ code });
    const errors = (await module.getCompilationInfo()).messages.filter((message) => message.type === "error");
    if (errors.length) throw new Error(`WGSL: ${errors.map((one) => `${one.lineNum}:${one.linePos} ${one.message}`).join("; ")}`);
    return module;
  };

  /**
   * A shader module made the first time a pipeline needs it, as every pipeline here is: each costs the browser's GPU process
   * its compiled program for the life of the page, and a scene of a few hundred atoms draws with a handful of them. An error in
   * one is the device's own, as a pipeline's is (`uncaptured`).
   */
  const moduleLater = (code: () => string) => once(() => device.createShaderModule({ code: code() }) as GPUShaderModule);
  const sphere = moduleLater(() => sphereShader(false));
  const sphereFull = moduleLater(() => sphereShader(true));
  const stick = moduleLater(() => stickShader(false));
  const stickFull = moduleLater(() => stickShader(true));
  const badge = moduleLater(() => BADGE);
  const surface = moduleLater(() => SURFACE);
  const shapeModule = moduleLater(() => SHAPE);
  const pyramidModule = moduleLater(() => PYRAMID);
  const cullModule = moduleLater(() => CULL);
  const arrow = moduleLater(() => ARROW);
  const pair = moduleLater(() => markerPair(pairListed));
  const cover = moduleLater(() => COVERAGE);
  const pyramidSingleModule = moduleLater(() => PYRAMID_SINGLE);

  /** Whether a mesh needs the full atom or stick shader: sectors, or a border cut by the parts depth. */
  const fullFor = (item: Item): boolean => Boolean(item.material.uniforms.sectorRows || item.material.uniforms.partsDepth);

  const drawPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [drawLayout] });

  const badgePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [badgeLayout] });

  const arrowPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [arrowLayout] });

  const surfacePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [surfaceLayout] });

  /** One pipeline per kind and draw policy, as three's material state would set them. */
  const pipelines = new Map<string, GPURenderPipeline>();

  /** How much nearer a one-layer group's colour draw stands than its depth draw (`layerBias`): past f32 rounding at any depth. */
  const LAYER_BIAS = 1e-6;

  /**
   * `layer` draws a one-layer group's depth alone (opaque, written), or its colour over that depth (blended, unwritten,
   * `LAYER_BIAS` nearer), in place of its material's own state.
   */
  const pipelineFor = (item: Item, depthFormat: GPUTextureFormat, layer?: "depth" | "colour", planar = false): GPURenderPipeline => {
    const m = item.material;
    const compare = m.depthTest ? DEPTH_FUNCTIONS[m.depthFunc] : "always";
    // three tests the stencil only for a material that writes it (`stencilWrite`), with these functions and masks.
    const face: GPUStencilFaceState = m.stencilWrite
      ? { compare: STENCIL_FUNCTIONS[m.stencilFunc - 512], failOp: STENCIL_OPERATIONS[m.stencilFail],
        depthFailOp: STENCIL_OPERATIONS[m.stencilZFail], passOp: STENCIL_OPERATIONS[m.stencilZPass] }
      : { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "keep" };
    const readMask = m.stencilWrite ? m.stencilFuncMask : 0;
    const writeMask = m.stencilWrite ? m.stencilWriteMask : 0;
    // three's sides: FrontSide shows the front faces, BackSide the back ones, DoubleSide both.
    const cullMode: GPUCullMode = item.topology === "triangle-list" ? (["back", "front", "none"] as const)[m.side] : "none";
    const topology: GPUPrimitiveTopology = item.topology ?? "triangle-strip";
    const full = fullFor(item);
    const valued = ctx.looks.valued(item);
    const flat = Boolean(item.flat) && !full;
    const freeArrow = item.kind === "arrows" && Boolean(m.userData.freeArrows);
    // A surface or line set under an orthographic camera leaves its depth to the rasteriser (`planarDepthOf`).
    const leftToRaster = planar && (item.kind === "surfaces" || item.kind === "lines");
    const key = `${ctx.samples} ${depthFormat} ${item.kind} ${valued} ${full} ${flat} ${freeArrow} ${leftToRaster} ${topology} ${cullMode} ${m.transparent} ${m.depthWrite} ${compare} ${m.colorWrite} ${JSON.stringify(face)} ${readMask} ${writeMask} ${layer ?? ""}`;
    let made = pipelines.get(key);
    if (!made) {
      // A points scene draws through `viewer/points/`, never through a pipeline of these.
      const kind = item.kind as Exclude<Item["kind"], "points" | "regions" | "region-edge" | "density" | "coverage" | "far-volume" | "pieces">;
      const module = valued ? ctx.looks.module(kind === "atoms" ? sphereShader(full) : stickShader(full)) : { atoms: full ? sphereFull : sphere, bonds: full ? stickFull : stick, badges: badge, arrows: arrow, surfaces: surface, lines: surface }[kind]();
      const vertex = { atoms: "atomVertex", bonds: "stickVertex", badges: "badgeVertex", arrows: freeArrow ? "freeArrowVertex" : "arrowVertex", surfaces: "surfaceVertex", lines: "surfaceVertex" }[kind];
      const fragment = { atoms: flat ? "atomFragmentFlat" : "atomFragment", bonds: "stickFragment", badges: "badgeFragment", arrows: "arrowFragment", surfaces: "surfaceFragment", lines: "lineFragment" }[kind] + (leftToRaster ? "Planar" : "");
      const layout = valued ? ctx.looks.layoutOver(drawLayout) : { atoms: drawPipelineLayout, bonds: drawPipelineLayout, badges: badgePipelineLayout, arrows: arrowPipelineLayout,
        surfaces: surfacePipelineLayout, lines: surfacePipelineLayout }[kind];
      made = device.createRenderPipeline({
        layout,
        vertex: { module, entryPoint: vertex },
        fragment: {
          module,
          entryPoint: fragment,
          ...(layer === "colour" ? { constants: { layerBias: LAYER_BIAS } } : {}),
          targets: [{
            format,
            writeMask: m.colorWrite && layer !== "depth" ? GPUColorWrite.ALL : 0,
            // three's NormalBlending for a material that is not premultiplied.
            blend: m.transparent && layer !== "depth" ? {
              color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            } : undefined,
          }],
        },
        primitive: { topology, cullMode },
        depthStencil: { format: depthFormat, depthWriteEnabled: layer ? layer === "depth" : m.depthWrite, depthCompare: layer ? "less-equal" : compare,
          ...(depthFormat === STENCILLED ? { stencilFront: face, stencilBack: face, stencilReadMask: readMask, stencilWriteMask: writeMask } : {}) },
        multisample: { count: ctx.samples },
      });
      pipelines.set(key, made);
    }
    return made;
  };

  const pairPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [pairLayout] });

  /** A marker pair's pipeline: blended as a translucent marker is, depth tested and unwritten, stencil untouched. */
  const pairPipelineFor = (depthFormat: GPUTextureFormat): GPURenderPipeline => {
    const key = `pair ${depthFormat} ${ctx.samples}`;
    let made = pipelines.get(key);
    if (!made) {
      const face: GPUStencilFaceState = { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "keep" };
      made = device.createRenderPipeline({
        layout: pairPipelineLayout,
        vertex: { module: pair(), entryPoint: "pairVertex" },
        fragment: { module: pair(), entryPoint: "pairFragment", targets: [{ format, blend: {
          color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
        } }] },
        primitive: { topology: "triangle-strip" },
        depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "less-equal",
          ...(depthFormat === STENCILLED ? { stencilFront: face, stencilBack: face, stencilReadMask: 0, stencilWriteMask: 0 } : {}) },
        multisample: { count: ctx.samples },
      });
      pipelines.set(key, made);
    }
    return made;
  };

  const coverPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [coverLayout] });

  /** The coverage pass's points: blended at their coverage, depth tested and written, as `gl/coverage.ts` draws them. */
  const coverPipelineFor = (depthFormat: GPUTextureFormat, valued = false): GPURenderPipeline => {
    const key = `cover ${valued} ${depthFormat} ${ctx.samples}`;
    let made = pipelines.get(key);
    if (!made) {
      const face: GPUStencilFaceState = { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "keep" };
      made = device.createRenderPipeline({
        layout: valued ? ctx.looks.layoutOver(coverLayout) : coverPipelineLayout,
        vertex: { module: valued ? ctx.looks.module(COVERAGE, false) : cover(), entryPoint: "coverVertex" },
        fragment: { module: valued ? ctx.looks.module(COVERAGE, false) : cover(), entryPoint: "coverFragment", targets: [{ format, blend: {
          color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
        } }] },
        primitive: { topology: "point-list" },
        depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: "less-equal",
          ...(depthFormat === STENCILLED ? { stencilFront: face, stencilBack: face, stencilReadMask: 0, stencilWriteMask: 0 } : {}) },
        multisample: { count: ctx.samples },
      });
      pipelines.set(key, made);
    }
    return made;
  };

  /** An edged part's silhouette into the parts depth: depth alone, one sample, as GL's target is. */
  const writers = new Map<string, GPURenderPipeline>();

  const writerFor = (item: Item): GPURenderPipeline => {
    const valued = ctx.looks.valued(item), key = `${item.kind} ${valued}`;
    let made = writers.get(key);
    if (!made) {
      const module = valued ? ctx.looks.module(item.kind === "atoms" ? sphereShader(false) : stickShader(false)) : item.kind === "atoms" ? sphere() : stick();
      const prefix = item.kind === "atoms" ? "atom" : "stick";
      made = device.createRenderPipeline({
        layout: valued ? ctx.looks.layoutOver(drawLayout) : drawPipelineLayout,
        vertex: { module, entryPoint: `${prefix}Vertex` },
        fragment: { module, entryPoint: `${prefix}Fragment`, targets: [] },
        primitive: { topology: "triangle-strip" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" },
      });
      writers.set(key, made);
    }
    return made;
  };

  /** A compute pipeline of `module`'s `entryPoint`, made the first time it is dispatched. */
  const compute = (layout: GPUBindGroupLayout, module: () => GPUShaderModule, entryPoint: string) =>
    once(() => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: module(), entryPoint } }) as GPUComputePipeline);

  const shapeAll = compute(shapeLayout, shapeModule, "shape");

  const firstLevel = compute(pyramidLayout, pyramidModule, "first");

  const nextLevel = compute(pyramidLayout, pyramidModule, "next");

  const firstLevelSingle = compute(pyramidLayoutSingle, pyramidSingleModule, "first");

  const nextLevelSingle = compute(pyramidLayoutSingle, pyramidSingleModule, "next");

  const test = compute(cullLayout, cullModule, "test");

  const scan = compute(cullLayout, cullModule, "scan");

  const scatter = compute(cullLayout, cullModule, "scatter");

  const splatter = SPLAT_PIXELS ? await splatterFor(device, format, ctx.restingSamples, moduleOf) : null;

  const overhang = await overhanging;

  /** The points path, made the first time a frame holds a points scene. */
  let pointer: PointsDrawer | null = null;

  let pointerStarted = false;

  const pointerFor = (): PointsDrawer | null => {
    if (!pointerStarted) {
      pointerStarted = true;
      pointsDrawerFor(device, format, ctx.restingSamples, moduleOf, ctx.redraw).then((made) => {
        pointer = made;
        ctx.redraw();
      }, (failure) => {
        error ??= `the points path: ${String(failure)}`;
        ctx.redraw();
      });
    }
    return pointer;
  };
return {
    adapter: { enumerable: true, get: () => adapter },
    stamped: { enumerable: true, get: () => stamped },
    overhang: { enumerable: true, get: () => overhang },
    exactStencil: { enumerable: true, get: () => exactStencil },
    STENCILLED: { enumerable: true, get: () => STENCILLED },
    depthFormatOf: { enumerable: true, get: () => depthFormatOf },
    device: { enumerable: true, get: () => device },
    release: { enumerable: true, get: () => () => {
      device.removeEventListener("uncapturederror", uncaptured);
      opened.release();
    } },
    error: { enumerable: true, get: () => error, set: (value: DrawerContext["error"]) => { error = value; } },
    context: { enumerable: true, get: () => context },
    format: { enumerable: true, get: () => format },
    U: { enumerable: true, get: () => U },
    VF: { enumerable: true, get: () => VF },
    V: { enumerable: true, get: () => V },
    C: { enumerable: true, get: () => C },
    uniform: { enumerable: true, get: () => uniform },
    grouped: { enumerable: true, get: () => grouped },
    read: { enumerable: true, get: () => read },
    write: { enumerable: true, get: () => write },
    layoutOf: { enumerable: true, get: () => layoutOf },
    F: { enumerable: true, get: () => F },
    drawLayout: { enumerable: true, get: () => drawLayout },
    shapeLayout: { enumerable: true, get: () => shapeLayout },
    cullLayout: { enumerable: true, get: () => cullLayout },
    surfaceLayout: { enumerable: true, get: () => surfaceLayout },
    badgeLayout: { enumerable: true, get: () => badgeLayout },
    arrowLayout: { enumerable: true, get: () => arrowLayout },
    pyramidLayout: { enumerable: true, get: () => pyramidLayout },
    pyramidLayoutSingle: { enumerable: true, get: () => pyramidLayoutSingle },
    pairLayout: { enumerable: true, get: () => pairLayout },
    coverLayout: { enumerable: true, get: () => coverLayout },
    coverPipelineFor: { enumerable: true, get: () => coverPipelineFor },
    pairPipelineFor: { enumerable: true, get: () => pairPipelineFor },
    pairListed: { enumerable: true, get: () => pairListed },
    moduleOf: { enumerable: true, get: () => moduleOf },
    moduleLater: { enumerable: true, get: () => moduleLater },
    sphere: { enumerable: true, get: sphere },
    sphereFull: { enumerable: true, get: sphereFull },
    stick: { enumerable: true, get: stick },
    stickFull: { enumerable: true, get: stickFull },
    badge: { enumerable: true, get: badge },
    surface: { enumerable: true, get: surface },
    shapeModule: { enumerable: true, get: shapeModule },
    pyramidModule: { enumerable: true, get: pyramidModule },
    cullModule: { enumerable: true, get: cullModule },
    fullFor: { enumerable: true, get: () => fullFor },
    drawPipelineLayout: { enumerable: true, get: () => drawPipelineLayout },
    badgePipelineLayout: { enumerable: true, get: () => badgePipelineLayout },
    surfacePipelineLayout: { enumerable: true, get: () => surfacePipelineLayout },
    pipelines: { enumerable: true, get: () => pipelines },
    pipelineFor: { enumerable: true, get: () => pipelineFor },
    writers: { enumerable: true, get: () => writers },
    writerFor: { enumerable: true, get: () => writerFor },
    compute: { enumerable: true, get: () => compute },
    shapeAll: { enumerable: true, get: shapeAll },
    firstLevel: { enumerable: true, get: firstLevel },
    nextLevel: { enumerable: true, get: nextLevel },
    firstLevelSingle: { enumerable: true, get: firstLevelSingle },
    nextLevelSingle: { enumerable: true, get: nextLevelSingle },
    test: { enumerable: true, get: test },
    scan: { enumerable: true, get: scan },
    scatter: { enumerable: true, get: scatter },
    splatter: { enumerable: true, get: () => splatter },
    pointer: { enumerable: true, get: () => pointer, set: (value: DrawerContext["pointer"]) => { pointer = value; } },
    pointerStarted: { enumerable: true, get: () => pointerStarted, set: (value: DrawerContext["pointerStarted"]) => { pointerStarted = value; } },
    pointerFor: { enumerable: true, get: () => pointerFor }
};
}
