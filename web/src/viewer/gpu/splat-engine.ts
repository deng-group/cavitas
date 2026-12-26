/**
 * The engine's size bin (`spec/rendering/md60.md`, "Size bin"): on a moving frame drawn at one sample, the small atoms
 * of the shared engine's groups are drawn by compute rather than by quads. Two passes over each group's rows keep, a word
 * a drawn pixel, the nearest atom whose quad covers the pixel's centre and whose ray meets its sphere there (the two-pass
 * 32-bit form of Schuetz et al., 2021; `gpu/splat-engine-wgsl.ts`), and one triangle over the frame shades each owned
 * pixel, before every other draw. A splatted atom has no quad and no culling test row (`splats`), and a block whose
 * atoms are all splatted is left out of culling whole (`blockWithoutQuads` in `gpu/shader-cull-blocks.ts`).
 *
 * The radius it takes, in device pixels, comes from the device profile (`splat.pixels`, default `ENGINE_SPLAT_PIXELS`);
 * `window.__CAVITAS_ENGINE_SPLAT__`, read once at boot, `false` turns it off and a number between 0 and 4 replaces it.
 * Usage: `const bin = await engineSplatterFor(device, format, moduleOf, pixels); bin.plan(items, view, isEngine)`, then
 * `bin.run(...)` with the planned items' jobs where the frame's passes begin.
 */
import { once } from "../../lib/once";
import { htmlBoot } from "../../state/html-boot";
import type { FrameView, Item } from "./drawer-context";
import { splattable, subpixelsOf } from "./splat";
import { engineResolveShader, engineSplatShader } from "./splat-engine-wgsl";
import { LessEqualDepth } from "three";
import type { AtomLooks } from "./atom-looks";

/** The default radius, in device pixels, at or under which an engine atom is splatted on a moving frame. */
export const ENGINE_SPLAT_PIXELS = 1.5;

/**
 * The radius a device draws its engine atoms by compute at: the boot switch, else its profile's `splat.pixels` (0 to 4),
 * else `ENGINE_SPLAT_PIXELS`; 0 turns the size bin off. Never a choice by device name.
 */
export function engineSplatPixelsOf(profile: { readonly splat?: { readonly pixels?: number } } | null): number {
  const asked = htmlBoot("__CAVITAS_ENGINE_SPLAT__");
  if (asked === false) return 0;
  const within = (value: unknown): value is number => typeof value === "number" && value >= 0 && value <= 4;
  if (within(asked)) return asked;
  return within(profile?.splat?.pixels) ? profile!.splat!.pixels! : ENGINE_SPLAT_PIXELS;
}

/** A group's sites' box (lowest corner, highest corner) in its mesh's space, and its largest atom radius. */
export interface SplatExtent { readonly box: ArrayLike<number>; readonly radius: number }

/** How far, in angstroms, a site may stray from the box its cells were made from before the estimate below misjudges. */
const STRAY = 8;
/** The least share of a group's projected box on the frame for its splat to pay: the passes visit every row. */
const ON_FRAME = 0.5;
/** How many times the bin's radius the group's largest atom may be at the box's farthest corner: larger ones keep their quads. */
const LARGEST = 2;

/**
 * Whether splatting a group repays its two passes over every row, a judgement of speed only (the picture is the same
 * either way): its box (`extent`, grown by `STRAY`) lies in front of the camera, at least `ON_FRAME` of its projected
 * rectangle is on the frame, and its largest atom at the box's farthest corner is at most `LARGEST` times `pixels` drawn pixels, so
 * the atoms the size bin takes are a large share of those on show. A close view, mostly off the frame or of large
 * atoms, keeps its quads and their block-first culling.
 * @param modelView the group's mesh-to-view matrix, column major
 * @param projection the camera's projection, column major
 * @param height drawn device pixels tall
 */
export function worthSplatting(extent: SplatExtent, modelView: ArrayLike<number>, projection: ArrayLike<number>, height: number, pixels: number): boolean {
  const m = modelView, P = projection;
  const lo = [extent.box[0] - STRAY, extent.box[1] - STRAY, extent.box[2] - STRAY];
  const hi = [extent.box[3] + STRAY, extent.box[4] + STRAY, extent.box[5] + STRAY];
  const perspective = P[15] < 0.5;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, farthest = 0;
  for (let corner = 0; corner < 8; corner += 1) {
    const p = [corner & 1 ? hi[0] : lo[0], corner & 2 ? hi[1] : lo[1], corner & 4 ? hi[2] : lo[2]];
    const v = [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
    const w = perspective ? -v[2] : 1;
    if (w <= 1e-6) return false;
    const x = (P[0] * v[0] + P[8] * v[2] + P[12]) / w, y = (P[5] * v[1] + P[9] * v[2] + P[13]) / w;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    farthest = Math.max(farthest, -v[2]);
  }
  const area = (x1 - x0) * (y1 - y0);
  const seen = Math.max(0, Math.min(x1, 1) - Math.max(x0, -1)) * Math.max(0, Math.min(y1, 1) - Math.max(y0, -1));
  const perAngstrom = (P[5] * height) / 2 / (perspective ? farthest : 1);
  return area > 0 && seen >= ON_FRAME * area && extent.radius * perAngstrom <= LARGEST * pixels;
}

/**
 * The items a moving frame splats, in draw order: the engine's plain opaque atom groups (`splattable`) whose splat
 * repays it (`worthSplatting`), on a frame of one sample drawn at a share of the canvas, not a tile, where every opaque
 * item drawn before the first of them tests and writes depth with less-equal, so drawing the splats first changes the
 * frame only where two depths tie.
 */
export function engineSplatPlan(items: readonly Item[], view: FrameView, samples: number, isEngine: (item: Item) => boolean,
  extentOf: (item: Item) => SplatExtent | null, pixels: number): Item[] {
  if (samples !== 1 || (view.share ?? 1) >= 1 || view.tile) return [];
  const opaque = items.filter((item) => item.count > 0 && !item.partsWriter && !item.material.transparent);
  const pays = (item: Item): boolean => {
    const extent = extentOf(item);
    return Boolean(extent && worthSplatting(extent, item.modelView.elements, view.projection.elements, view.height, pixels));
  };
  const takes = (item: Item): boolean => isEngine(item) && splattable(item) && pays(item);
  const first = opaque.findIndex(takes);
  if (first < 0) return [];
  const ordered = opaque.slice(0, first).every(({ material: m }) => m.depthTest && m.depthWrite && m.depthFunc === LessEqualDepth);
  return ordered ? opaque.filter(takes) : [];
}

/** One splatted engine group: its uniforms' offset, its row count, the row store's buffer and the positions it reads. */
export interface EngineSplatJob {
  readonly offset: number;
  readonly count: number;
  readonly rows: GPUBuffer;
  readonly positions: GPUBuffer;
  /** Drawn as a layer's values say (`gpu/atom-looks.ts`). */
  readonly valued: boolean;
}

/** What every job reads alike: the frame's and the groups' uniforms. */
export interface EngineSplatShared {
  readonly frame: GPUBuffer;
  readonly group: GPUBuffer;
  readonly groupSize: number;
  readonly looks: AtomLooks;
}

export interface EngineSplatter {
  /** The radius, in device pixels, the groups' uniforms carry as `splatBelow`. */
  readonly pixels: number;
  /** Per job of the last run, its counts: rows splatted, then 1 if any. */
  readonly counts: readonly GPUBuffer[];
  /** The two compute passes over `jobs`, then their resolve into the pass `resolvePass` begins (it clears the targets). */
  run(encoder: GPUCommandEncoder, size: readonly [number, number], jobs: readonly EngineSplatJob[], shared: EngineSplatShared,
    resolvePass: () => GPURenderPassEncoder, depthFormat: GPUTextureFormat, stamps?: GPUComputePassTimestampWrites): void;
  held(): number;
  /** The owners' buffer given back; the next run makes it again. */
  rest(): void;
  dispose(): void;
}

const ROWS_A_GROUP = 256;
/** `GPUShaderStage.COMPUTE` and `FRAGMENT`, as numbers: the module loads where WebGPU's globals do not exist. */
const C = 4;
const F = 2;

/** A bind group layout of buffers: [binding, visibility, buffer layout] each. */
const layoutOf = (device: GPUDevice, entries: [number, number, GPUBufferBindingLayout][]): GPUBindGroupLayout =>
  device.createBindGroupLayout({ entries: entries.map(([binding, visibility, buffer]) => ({ binding, visibility, buffer })) });

/** The compute layout: frame, group, rows, positions, owners, counts, batch. */
const computeLayoutOf = (device: GPUDevice): GPUBindGroupLayout => layoutOf(device, [[0, C, { type: "uniform" }],
  [1, C, { type: "uniform", hasDynamicOffset: true }], [2, C, { type: "read-only-storage" }], [3, C, { type: "read-only-storage" }],
  [4, C, { type: "storage" }], [5, C, { type: "storage" }], [6, C, { type: "uniform" }]]);

/** The resolve's layout, its fragments' bindings: frame, group, rows, positions, owners. */
const resolveLayoutOf = (device: GPUDevice): GPUBindGroupLayout => layoutOf(device, [[0, F, { type: "uniform" }],
  [1, F, { type: "uniform", hasDynamicOffset: true }], [2, F, { type: "read-only-storage" }], [3, F, { type: "read-only-storage" }],
  [4, F, { type: "storage" }]]);

/** The resolve pipeline for a depth format: one sample, depth tested less-equal and written, stencil kept. */
function resolvePipelineOf(device: GPUDevice, layout: GPUPipelineLayout, module: GPUShaderModule, format: GPUTextureFormat, depthFormat: GPUTextureFormat): GPURenderPipeline {
  const keep: GPUStencilFaceState = { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "keep" };
  return device.createRenderPipeline({ layout, vertex: { module, entryPoint: "wholeVertex" },
    fragment: { module, entryPoint: "wholeFragment", targets: [{ format }] }, primitive: { topology: "triangle-list" },
    depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: "less-equal",
      ...(depthFormat.includes("stencil") ? { stencilFront: keep, stencilBack: keep, stencilReadMask: 0, stencilWriteMask: 0 } : {}) } });
}

/** A storage buffer of `bytes` (at least 16). */
const storageOf = (device: GPUDevice, bytes: number, extra = 0): GPUBuffer =>
  device.createBuffer({ size: Math.max(16, bytes), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | extra });

/** The size bin on `device`, drawing into targets of `format`, splatting atoms of `pixels` device pixels or less. */
export async function engineSplatterFor(device: GPUDevice, format: GPUTextureFormat, pixels: number,
  moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<EngineSplatter> {
  const subpixels = await subpixelsOf(device, moduleOf);
  const splatModule = once(() => device.createShaderModule({ code: engineSplatShader(subpixels) }) as GPUShaderModule);
  const resolveModule = once(() => device.createShaderModule({ code: engineResolveShader(subpixels) }) as GPUShaderModule);
  const computeLayout = computeLayoutOf(device);
  const resolveLayout = resolveLayoutOf(device);
  const computePipelines = device.createPipelineLayout({ bindGroupLayouts: [computeLayout] });
  const [nearest, owner] = ["nearest", "owner"].map((entryPoint) => once(() => device.createComputePipeline({ layout: computePipelines, compute: { module: splatModule(), entryPoint } }) as GPUComputePipeline));
  const resolvePipelines = device.createPipelineLayout({ bindGroupLayouts: [resolveLayout] });
  const resolvers = new Map<string, GPURenderPipeline>();
  const resolverFor = (depthFormat: GPUTextureFormat, looks: AtomLooks | null): GPURenderPipeline => {
    const key = `${depthFormat} ${looks !== null}`;
    let made = resolvers.get(key);
    if (!made) resolvers.set(key, (made = resolvePipelineOf(device, looks ? looks.layoutOver(resolveLayout) : resolvePipelines, looks ? looks.module(engineResolveShader(subpixels)) : resolveModule(), format, depthFormat)));
    return made;
  };
  let owners: GPUBuffer | null = null;
  const counts: GPUBuffer[] = [];
  const batches: GPUBuffer[] = [];
  /** The owners' buffer, a word a drawn pixel, grown and never shrunk while the share moves. */
  const ownersFor = (width: number, height: number): GPUBuffer => {
    if (owners && owners.size >= width * height * 4) return owners;
    owners?.destroy();
    return (owners = storageOf(device, width * height * 4));
  };
  /** Each job's counts and batch, made as more jobs come. */
  const jobBuffers = (jobs: readonly EngineSplatJob[]): void => {
    while (counts.length < jobs.length) {
      counts.push(storageOf(device, 16, GPUBufferUsage.COPY_SRC));
      batches.push(device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    }
    jobs.forEach((job, at) => device.queue.writeBuffer(batches[at], 0, new Uint32Array([job.count, 0, 0, 0])));
  };
  return {
    pixels,
    counts,
    run(encoder, [width, height], jobs, shared, resolvePass, depthFormat, stamps) {
      const words = ownersFor(width, height);
      jobBuffers(jobs);
      encoder.clearBuffer(words, 0, width * height * 4);
      jobs.forEach((_, at) => encoder.clearBuffer(counts[at]));
      const group = { buffer: shared.group, size: shared.groupSize };
      const computeGroups = jobs.map((job, at) => device.createBindGroup({ layout: computeLayout, entries: [{ buffer: shared.frame }, group,
        { buffer: job.rows }, { buffer: job.positions }, { buffer: words }, { buffer: counts[at] }, { buffer: batches[at] }]
        .map((resource, binding) => ({ binding, resource })) }));
      const splatting = encoder.beginComputePass({ timestampWrites: stamps });
      shared.looks.bind(splatting);
      for (const [entryPoint, pipeline] of [["nearest", nearest], ["owner", owner]] as const) {
        jobs.forEach((job, at) => {
          splatting.setPipeline(job.valued ? shared.looks.compute(computeLayout, engineSplatShader(subpixels), entryPoint) : pipeline());
          splatting.setBindGroup(0, computeGroups[at], [job.offset]);
          const blocks = Math.ceil(Math.max(1, job.count) / ROWS_A_GROUP);
          splatting.dispatchWorkgroups(Math.min(blocks, 65535), Math.ceil(blocks / 65535));
        });
      }
      splatting.end();
      const resolving = resolvePass();
      jobs.forEach((job) => {
        resolving.setPipeline(resolverFor(depthFormat, job.valued ? shared.looks : null));
        resolving.setBindGroup(0, device.createBindGroup({ layout: resolveLayout, entries: [{ buffer: shared.frame }, group,
          { buffer: job.rows }, { buffer: job.positions }, { buffer: words }].map((resource, binding) => ({ binding, resource })) }), [job.offset]);
        resolving.draw(3);
      });
      resolving.end();
    },
    held: () => (owners?.size ?? 0) + (counts.length + batches.length) * 16,
    rest() {
      owners?.destroy();
      owners = null;
    },
    dispose() {
      owners?.destroy();
      owners = null;
      for (const buffer of [...counts.splice(0), ...batches.splice(0)]) buffer.destroy();
    },
  };
}
