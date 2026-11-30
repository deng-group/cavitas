import { htmlBoot } from "../../state/html-boot";
/**
 * Small atoms drawn without quads (`spec/rendering/webgpu.md`, "The splat path").
 *
 * Behind a boot switch, `window.__CAVITAS_SPLAT__`: `true` splats every atom of `SPLAT_PIXELS` device pixels of
 * radius or less in a plainly drawn group, a number sets another radius (for measuring), anything else leaves the
 * path off. A splatted atom gets no quad and no culling test: `splats` in `gpu/shaders.ts` gives it radius 0 there.
 * Instead two compute passes keep, for every pixel, the nearest splatted atom whose quad would shade it
 * (`gpu/splat-shaders.ts`), and a resolve pass draws those pixels into the frame's targets before anything else, as
 * the atoms' own fragments would draw them; every other row and mesh is then drawn over them, depth tested as usual.
 */
import { LessEqualDepth } from "three";
import type { Item } from "./drawer";
import { listedCullerFor, type ListedCuller } from "./splat-cull";
import { classifyShader, resolveShader, splatShader } from "./splat-shaders";

/** The largest radius in device pixels an atom is splatted at: the prototype's (Research experiment 60, proto10m v4). */
const SPLAT_RADIUS = 1.25;

/** The splat radius the page asked for at boot, in device pixels; 0 leaves the path off. */
export const SPLAT_PIXELS: number = (() => {
  const asked = htmlBoot("__CAVITAS_SPLAT__");
  if (asked === true) return SPLAT_RADIUS;
  return typeof asked === "number" && asked > 0 ? asked : 0;
})();

const valueOf = (item: Item, name: string, otherwise = 0): number =>
  (item.material.uniforms[name]?.value as number | undefined) ?? otherwise;

/**
 * Whether an item's atoms may be splatted: a group's opaque atoms that culling may leave out (`backend.ts`), drawn
 * plainly: no sectors, no border cut by the parts depth, no stencil mark, not a marker's profile, not a rim, not held
 * in front, testing and writing depth as three's default does.
 */
export function splattable(item: Item): boolean {
  const m = item.material;
  // A repeat's copies may be kept compact on the card (gpu/copy-rows.ts), which the splat pass does not read.
  return item.kind === "atoms" && item.culled && !item.partsWriter && !item.copies && !m.transparent && m.colorWrite && m.depthWrite && m.depthTest &&
    m.depthFunc === LessEqualDepth && !m.stencilWrite && !m.uniforms.sectorRows && !m.uniforms.partsDepth && !m.userData.inFront &&
    valueOf(item, "profile") === 0 && valueOf(item, "backFace") === 0 && valueOf(item, "useSites", 1) >= 0.5;
}

/**
 * The items a frame splats, in draw order: every splattable one, where every opaque item drawn before the first of
 * them tests and writes depth, so drawing the splats first changes the frame only where two depths tie. None for a
 * tile of a picture, or with the switch off.
 */
export function splatPlan(items: readonly Item[], tiled: boolean): Item[] {
  if (!SPLAT_PIXELS || tiled) return [];
  const opaque = items.filter((item) => !item.partsWriter && !item.material.transparent);
  const first = opaque.findIndex(splattable);
  if (first < 0) return [];
  const ordered = opaque.slice(0, first).every(({ material: m }) => m.depthTest && m.depthWrite && m.depthFunc === LessEqualDepth);
  return ordered ? opaque.filter(splattable) : [];
}

/** One splatted item: its uniforms' offset, its rows, and the buffers its shapes and presence are read from. */
export interface SplatJob {
  readonly offset: number;
  readonly count: number;
  readonly rows: GPUBuffer;
  readonly shapes: GPUBuffer;
  /** The shape pass's `Rows` uniform: kind and count. */
  readonly batch: GPUBuffer;
  readonly positions: readonly GPUBuffer[];
}

/** What every job reads alike: the frame's and the groups' uniforms. */
export interface SplatShared {
  readonly frame: GPUBuffer;
  readonly group: GPUBuffer;
  readonly groupSize: number;
}

export interface Splatter {
  /**
   * The two compute passes over `jobs`, then their resolve into the pass `resolvePass` begins (which clears the
   * frame's targets), one triangle a job.
   */
  run(encoder: GPUCommandEncoder, size: readonly [number, number], jobs: readonly SplatJob[], shared: SplatShared,
    resolvePass: () => GPURenderPassEncoder, depthFormat: GPUTextureFormat, stamps?: GPUComputePassTimestampWrites): void;
  /** The steps a pixel the rasterizer puts a vertex on, as `subpixelsOf` measured them. */
  readonly subpixels: number;
  /**
   * Per job of the last run, a buffer whose first word counts the rows it splatted, whose second is 1 if any, and
   * whose third counts its quad candidates; the first job's fourth word counts the pixels resolved sample by sample.
   */
  readonly counts: readonly GPUBuffer[];
  /** Per job of the last run, the rows it left for quads, and the dispatch a listed cull of them sizes. */
  readonly listed: readonly { readonly candidates: GPUBuffer; readonly dispatch: GPUBuffer }[];
  /** Culls a job's listed rows alone (`gpu/splat-cull.ts`). */
  readonly culler: ListedCuller;
  held(): number;
  dispose(): void;
}

const BLOCK_ROWS = 256;

/** The probe's columns, and the fraction of a pixel its edges step by from one column to the next. */
const PROBE_COLUMNS = 256;
const PROBE_STEP = 1 / 4096;

/**
 * How many steps a pixel the rasterizer puts a vertex on, measured: column j of a one-row target is covered from
 * j + 0.5 + j / 4096 on, so its centre is covered only while that edge rounds down onto it, which it does for the
 * first half-step's worth of columns. 4 bits on SwiftShader's Vulkan, 8 on D3D.
 */
export async function subpixelsOf(device: GPUDevice, moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<number> {
  const module = await moduleOf(/* wgsl */ `
@vertex fn probeVertex(@builtin(vertex_index) vertex: u32, @builtin(instance_index) column: u32) -> @builtin(position) vec4f {
  let left = f32(column) + 0.5 + f32(column) * ${PROBE_STEP};
  let x = select(left, f32(column) + 1.0, (vertex & 1u) == 1u);
  return vec4f(x / ${PROBE_COLUMNS}.0 * 2.0 - 1.0, select(1.0, -1.0, vertex >= 2u), 0.0, 1.0);
}
@fragment fn probeFragment() -> @location(0) vec4f { return vec4f(1.0); }`);
  const target = device.createTexture({ size: [PROBE_COLUMNS, 1], format: "r8unorm", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
  const read = device.createBuffer({ size: PROBE_COLUMNS, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const pipeline = device.createRenderPipeline({ layout: "auto", vertex: { module, entryPoint: "probeVertex" },
    fragment: { module, entryPoint: "probeFragment", targets: [{ format: "r8unorm" }] }, primitive: { topology: "triangle-strip" } });
  const encoder = device.createCommandEncoder();
  const pass = encoder.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] }] });
  pass.setPipeline(pipeline);
  pass.draw(4, PROBE_COLUMNS);
  pass.end();
  encoder.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: PROBE_COLUMNS }, [PROBE_COLUMNS, 1]);
  device.queue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const covered = new Uint8Array(read.getMappedRange()).findIndex((value) => value === 0);
  read.unmap();
  read.destroy();
  target.destroy();
  const columns = covered < 0 ? PROBE_COLUMNS : covered;
  return columns === 0 ? 65536 : 2 ** Math.max(1, Math.round(Math.log2(1 / (columns * PROBE_STEP))) - 1);
}

/** The splat path on `device`, drawing into targets of `format` with `samples` samples a pixel. */
export async function splatterFor(device: GPUDevice, format: GPUTextureFormat, samples: number,
  moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<Splatter> {
  const subpixels = await subpixelsOf(device, moduleOf);
  const [splatModule, resolveModule, classifyModule] = await Promise.all([moduleOf(splatShader(subpixels)),
    moduleOf(resolveShader(subpixels)), moduleOf(classifyShader)]);
  const classifyLayout = device.createBindGroupLayout({ entries: (["uniform", "read-only-storage", "storage"] as const).map((type, binding) =>
    ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })) });
  const classify = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [classifyLayout] }),
    compute: { module: classifyModule, entryPoint: "classify" } });
  const C = GPUShaderStage.COMPUTE;
  // Frame, group, rows, shapes, the samples' depths and owners, the row counts, the batch.
  const kinds: [number, GPUBufferBindingLayout][] = [[0, { type: "uniform" }], [1, { type: "uniform", hasDynamicOffset: true }],
    [2, { type: "read-only-storage" }], [3, { type: "read-only-storage" }], [4, { type: "storage" }], [5, { type: "storage" }], [6, { type: "storage" }],
    [7, { type: "uniform" }], [8, { type: "storage" }]];
  const layout = device.createBindGroupLayout({ entries: kinds.map(([binding, buffer]) => ({ binding, visibility: C, buffer })) });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const nearest = device.createComputePipeline({ layout: pipelineLayout, compute: { module: splatModule, entryPoint: "nearest" } });
  const sizes = device.createComputePipeline({ layout: pipelineLayout, compute: { module: splatModule, entryPoint: "sizes" } });
  const owner = device.createComputePipeline({ layout: pipelineLayout, compute: { module: splatModule, entryPoint: "owner" } });
  // The draw layout's bindings that the resolve reads, visible to its fragments: frame, group, rows, shapes, owners
  // (as the draw's list) and the four position frames.
  const VF = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const bufferOf = (binding: number): GPUBufferBindingLayout =>
    binding < 2 ? { type: "uniform", hasDynamicOffset: binding === 1 } : { type: "read-only-storage" };
  const drawLayout = device.createBindGroupLayout({ entries: [0, 1, 2, 3, 4, 5, 7, 8, 9, 10].map((binding) =>
    ({ binding, visibility: VF, buffer: bufferOf(binding) })) });
  const resolveLayout = device.createPipelineLayout({ bindGroupLayouts: [drawLayout] });
  const resolvers = new Map<string, GPURenderPipeline>();
  /** The resolve of whole pixels (one triangle over the frame) or of the listed pixels' samples (points). */
  const resolverFor = (depthFormat: GPUTextureFormat, perSample: boolean): GPURenderPipeline => {
    let made = resolvers.get(`${depthFormat} ${perSample}`);
    if (!made) {
      const keep: GPUStencilFaceState = { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "keep" };
      made = device.createRenderPipeline({
        layout: resolveLayout,
        vertex: { module: resolveModule, entryPoint: perSample ? "mixedVertex" : "wholeVertex" },
        fragment: { module: resolveModule, entryPoint: perSample ? "sampleFragment" : "wholeFragment", targets: [{ format }] },
        primitive: { topology: perSample ? "point-list" : "triangle-list" },
        depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: "less-equal",
          ...(depthFormat.includes("stencil") ? { stencilFront: keep, stencilBack: keep, stencilReadMask: 0, stencilWriteMask: 0 } : {}) },
        multisample: { count: samples },
      });
      resolvers.set(`${depthFormat} ${perSample}`, made);
    }
    return made;
  };
  /** A word a sample of the frame: its nearest splatted depth, then the atom owning it. */
  /** And the pixels whose samples hold more than one atom, after their count; and the points drawn at them. */
  let pixels: { width: number; height: number; owners: GPUBuffer; mixed: GPUBuffer } | null = null;
  const points = device.createBuffer({ size: 16, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
  new Uint32Array(points.getMappedRange()).set([0, 1, 0, 0]);
  points.unmap();
  const counts: GPUBuffer[] = [];
  const listed: { candidates: GPUBuffer; dispatch: GPUBuffer }[] = [];
  const culler = await listedCullerFor(device, moduleOf);
  /** Per job, the resolve's indirect draw: one triangle, drawn once only where the job splatted a row. */
  const draws: GPUBuffer[] = [];
  const dropPixels = () => {
    pixels?.owners.destroy();
    pixels?.mixed.destroy();
    pixels = null;
  };
  const pixelsFor = (width: number, height: number) => {
    if (pixels && pixels.width === width && pixels.height === height) return pixels;
    dropPixels();
    pixels = { width, height, owners: device.createBuffer({ size: Math.max(16, width * height * samples * 4),
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }),
      mixed: device.createBuffer({ size: (width * height + 1) * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }) };
    return pixels;
  };
  return {
    subpixels,
    counts,
    listed,
    culler,
    run(encoder, [width, height], jobs, shared, resolvePass, depthFormat, stamps) {
      const { owners, mixed } = pixelsFor(width, height);
      while (counts.length < jobs.length) {
        counts.push(device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST }));
        const draw = device.createBuffer({ size: 16, usage: GPUBufferUsage.INDIRECT | GPUBufferUsage.COPY_DST, mappedAtCreation: true });
        new Uint32Array(draw.getMappedRange()).set([3, 0, 0, 0]);
        draw.unmap();
        draws.push(draw);
        listed.push({ candidates: device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE }),
          dispatch: device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDIRECT }) });
      }
      jobs.forEach((job, at) => {
        if (listed[at].candidates.size >= job.count * 4) return;
        listed[at].candidates.destroy();
        listed[at].candidates = device.createBuffer({ size: Math.max(16, job.count * 4), usage: GPUBufferUsage.STORAGE });
      });
      encoder.clearBuffer(owners);
      encoder.clearBuffer(mixed, 0, 4);
      jobs.forEach((_, at) => encoder.clearBuffer(counts[at]));
      const groups = jobs.map((job, at) => device.createBindGroup({ layout, entries: [shared.frame, shared.group, job.rows, job.shapes, owners,
        listed[at].candidates, counts[at], job.batch, listed[at].dispatch].map((buffer, n) => ({ binding: kinds[n][0], resource: n === 1 ? { buffer, size: shared.groupSize } : { buffer } })) }));
      const splatting = encoder.beginComputePass({ timestampWrites: stamps });
      for (const pipeline of [nearest, owner]) {
        splatting.setPipeline(pipeline);
        jobs.forEach((job, at) => {
          splatting.setBindGroup(0, groups[at], [job.offset]);
          const blocks = Math.ceil(Math.max(1, job.count) / BLOCK_ROWS);
          splatting.dispatchWorkgroups(Math.min(blocks, 65535), Math.ceil(blocks / 65535));
        });
      }
      splatting.setPipeline(sizes);
      jobs.forEach((job, at) => {
        splatting.setBindGroup(0, groups[at], [job.offset]);
        splatting.dispatchWorkgroups(1);
      });
      splatting.setPipeline(classify);
      splatting.setBindGroup(0, device.createBindGroup({ layout: classifyLayout, entries: [shared.frame, owners, mixed].map((buffer, binding) =>
        ({ binding, resource: { buffer } })) }));
      splatting.dispatchWorkgroups(Math.ceil(width / 16), Math.ceil(height / 16));
      splatting.end();
      encoder.copyBufferToBuffer(mixed, 0, points, 0, 4);
      encoder.copyBufferToBuffer(mixed, 0, counts[0], 12, 4);
      jobs.forEach((_, at) => encoder.copyBufferToBuffer(counts[at], 4, draws[at], 4, 4));
      const resolving = resolvePass();
      jobs.forEach((job, at) => {
        resolving.setBindGroup(0, device.createBindGroup({ layout: drawLayout, entries: [
          { binding: 0, resource: { buffer: shared.frame } },
          { binding: 1, resource: { buffer: shared.group, size: shared.groupSize } },
          { binding: 2, resource: { buffer: job.rows } },
          { binding: 3, resource: { buffer: job.shapes } },
          { binding: 4, resource: { buffer: owners } },
          { binding: 5, resource: { buffer: mixed } },
          ...job.positions.map((buffer, slot) => ({ binding: 7 + slot, resource: { buffer } })),
        ] }), [job.offset]);
        resolving.setPipeline(resolverFor(depthFormat, false));
        resolving.drawIndirect(draws[at], 0);
        resolving.setPipeline(resolverFor(depthFormat, true));
        resolving.drawIndirect(points, 0);
      });
      resolving.end();
    },
    held: () => (pixels ? pixels.owners.size + pixels.mixed.size : 0) + 16 + (counts.length + draws.length) * 16 +
      listed.reduce((sum, one) => sum + one.candidates.size + one.dispatch.size, 0),
    dispose() {
      dropPixels();
      points.destroy();
      for (const buffer of [...counts.splice(0), ...draws.splice(0), ...listed.splice(0).flatMap((one) => [one.candidates, one.dispatch])]) {
        buffer.destroy();
      }
    },
  };
}
