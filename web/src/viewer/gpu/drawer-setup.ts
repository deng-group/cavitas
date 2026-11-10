

import { SPLAT_PIXELS, splatterFor } from "./splat";
import { pointsDrawerFor, type PointsDrawer } from "../points/frame";

import { BADGE, CULL, PYRAMID, SHAPE, SURFACE, sphereShader, stickShader } from "./shaders";
import { Item, STENCIL_FUNCTIONS, STENCIL_OPERATIONS, SAMPLES, DEPTH_FUNCTIONS, DrawerContext } from "./drawer-context";
export async function drawerSetup(ctx: DrawerContext) {

  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: "high-performance" });

  if (!adapter) return null;

  const stamped = adapter.features.has("timestamp-query");

  // A stencil beside the depth, for the guests' and parts' edges; float depth where the card offers it with one.
  const exactStencil = adapter.features.has("depth32float-stencil8");

  const STENCILLED: GPUTextureFormat = exactStencil ? "depth32float-stencil8" : "depth24plus-stencil8";

  /** The depth target a frame needs: with a stencil only when a mesh in it marks or cuts one, as it costs twice the bytes. */
  const depthFormatOf = (items: readonly Item[]): GPUTextureFormat =>
    items.some((item) => item.material.stencilWrite) ? STENCILLED : "depth32float";

  const device = await adapter.requestDevice({
    requiredFeatures: [...(stamped ? ["timestamp-query" as const] : []), ...(exactStencil ? ["depth32float-stencil8" as const] : [])],
    requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxBufferSize: adapter.limits.maxBufferSize,
    },
  });

  let error: string | null = null;

  device.onuncapturederror = (event) => (error ??= event.error.message);

  void device.lost.then((info) => { error ??= `device lost: ${info.reason} ${info.message}`; ctx.redraw(); });

  const context = ctx.canvas.getContext("webgpu");

  if (!context) return null;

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

  const pyramidLayout = layoutOf([[C, uniform], [C, write], [C, uniform], [C, { texture: { sampleType: "depth", multisampled: true } }]]);

  const moduleOf = async (code: string): Promise<GPUShaderModule> => {
    const module = device.createShaderModule({ code });
    const errors = (await module.getCompilationInfo()).messages.filter((message) => message.type === "error");
    if (errors.length) throw new Error(`WGSL: ${errors.map((one) => `${one.lineNum}:${one.linePos} ${one.message}`).join("; ")}`);
    return module;
  };

  const [sphere, sphereFull, stick, stickFull, badge, surface, shapeModule, pyramidModule, cullModule] =
    await Promise.all([sphereShader(false), sphereShader(true), stickShader(false), stickShader(true), BADGE, SURFACE, SHAPE, PYRAMID, CULL]
      .map(moduleOf));

  /** Whether a mesh needs the full atom or stick shader: sectors, or a border cut by the parts depth. */
  const fullFor = (item: Item): boolean => Boolean(item.material.uniforms.sectorRows || item.material.uniforms.partsDepth);

  const drawPipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [drawLayout] });

  const badgePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [badgeLayout] });

  const surfacePipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [surfaceLayout] });

  /** One pipeline per kind and draw policy, as three's material state would set them. */
  const pipelines = new Map<string, GPURenderPipeline>();

  const pipelineFor = (item: Item, depthFormat: GPUTextureFormat): GPURenderPipeline => {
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
    const key = `${depthFormat} ${item.kind} ${full} ${topology} ${cullMode} ${m.transparent} ${m.depthWrite} ${compare} ${m.colorWrite} ${JSON.stringify(face)} ${readMask} ${writeMask}`;
    let made = pipelines.get(key);
    if (!made) {
      // A points scene draws through `viewer/points/`, never through a pipeline of these.
      const kind = item.kind as Exclude<Item["kind"], "points" | "regions" | "region-edge" | "density">;
      const module = { atoms: full ? sphereFull : sphere, bonds: full ? stickFull : stick, badges: badge, surfaces: surface, lines: surface }[kind];
      const vertex = { atoms: "atomVertex", bonds: "stickVertex", badges: "badgeVertex", surfaces: "surfaceVertex", lines: "surfaceVertex" }[kind];
      const fragment = { atoms: "atomFragment", bonds: "stickFragment", badges: "badgeFragment", surfaces: "surfaceFragment", lines: "lineFragment" }[kind];
      const layout = { atoms: drawPipelineLayout, bonds: drawPipelineLayout, badges: badgePipelineLayout,
        surfaces: surfacePipelineLayout, lines: surfacePipelineLayout }[kind];
      made = device.createRenderPipeline({
        layout,
        vertex: { module, entryPoint: vertex },
        fragment: {
          module,
          entryPoint: fragment,
          targets: [{
            format,
            writeMask: m.colorWrite ? GPUColorWrite.ALL : 0,
            // three's NormalBlending for a material that is not premultiplied.
            blend: m.transparent ? {
              color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
              alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
            } : undefined,
          }],
        },
        primitive: { topology, cullMode },
        depthStencil: { format: depthFormat, depthWriteEnabled: m.depthWrite, depthCompare: compare,
          ...(depthFormat === STENCILLED ? { stencilFront: face, stencilBack: face, stencilReadMask: readMask, stencilWriteMask: writeMask } : {}) },
        multisample: { count: SAMPLES },
      });
      pipelines.set(key, made);
    }
    return made;
  };

  /** An edged part's silhouette into the parts depth: depth alone, one sample, as GL's target is. */
  const writers = new Map<string, GPURenderPipeline>();

  const writerFor = (item: Item): GPURenderPipeline => {
    let made = writers.get(item.kind);
    if (!made) {
      const module = item.kind === "atoms" ? sphere : stick;
      const prefix = item.kind === "atoms" ? "atom" : "stick";
      made = device.createRenderPipeline({
        layout: drawPipelineLayout,
        vertex: { module, entryPoint: `${prefix}Vertex` },
        fragment: { module, entryPoint: `${prefix}Fragment`, targets: [] },
        primitive: { topology: "triangle-strip" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" },
      });
      writers.set(item.kind, made);
    }
    return made;
  };

  const compute = (layout: GPUBindGroupLayout, module: GPUShaderModule, entryPoint: string) =>
    device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint } });

  const shapeAll = compute(shapeLayout, shapeModule, "shape");

  const firstLevel = compute(pyramidLayout, pyramidModule, "first");

  const nextLevel = compute(pyramidLayout, pyramidModule, "next");

  const test = compute(cullLayout, cullModule, "test");

  const scan = compute(cullLayout, cullModule, "scan");

  const scatter = compute(cullLayout, cullModule, "scatter");

  const splatter = SPLAT_PIXELS ? await splatterFor(device, format, SAMPLES, moduleOf) : null;

  /** The points path, made the first time a frame holds a points scene. */
  let pointer: PointsDrawer | null = null;

  let pointerStarted = false;

  const pointerFor = (): PointsDrawer | null => {
    if (!pointerStarted) {
      pointerStarted = true;
      pointsDrawerFor(device, format, SAMPLES, moduleOf, ctx.redraw).then((made) => {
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
    exactStencil: { enumerable: true, get: () => exactStencil },
    STENCILLED: { enumerable: true, get: () => STENCILLED },
    depthFormatOf: { enumerable: true, get: () => depthFormatOf },
    device: { enumerable: true, get: () => device },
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
    pyramidLayout: { enumerable: true, get: () => pyramidLayout },
    moduleOf: { enumerable: true, get: () => moduleOf },
    sphere: { enumerable: true, get: () => sphere },
    sphereFull: { enumerable: true, get: () => sphereFull },
    stick: { enumerable: true, get: () => stick },
    stickFull: { enumerable: true, get: () => stickFull },
    badge: { enumerable: true, get: () => badge },
    surface: { enumerable: true, get: () => surface },
    shapeModule: { enumerable: true, get: () => shapeModule },
    pyramidModule: { enumerable: true, get: () => pyramidModule },
    cullModule: { enumerable: true, get: () => cullModule },
    fullFor: { enumerable: true, get: () => fullFor },
    drawPipelineLayout: { enumerable: true, get: () => drawPipelineLayout },
    badgePipelineLayout: { enumerable: true, get: () => badgePipelineLayout },
    surfacePipelineLayout: { enumerable: true, get: () => surfacePipelineLayout },
    pipelines: { enumerable: true, get: () => pipelines },
    pipelineFor: { enumerable: true, get: () => pipelineFor },
    writers: { enumerable: true, get: () => writers },
    writerFor: { enumerable: true, get: () => writerFor },
    compute: { enumerable: true, get: () => compute },
    shapeAll: { enumerable: true, get: () => shapeAll },
    firstLevel: { enumerable: true, get: () => firstLevel },
    nextLevel: { enumerable: true, get: () => nextLevel },
    test: { enumerable: true, get: () => test },
    scan: { enumerable: true, get: () => scan },
    scatter: { enumerable: true, get: () => scatter },
    splatter: { enumerable: true, get: () => splatter },
    pointer: { enumerable: true, get: () => pointer, set: (value: DrawerContext["pointer"]) => { pointer = value; } },
    pointerStarted: { enumerable: true, get: () => pointerStarted, set: (value: DrawerContext["pointerStarted"]) => { pointerStarted = value; } },
    pointerFor: { enumerable: true, get: () => pointerFor }
};
}
