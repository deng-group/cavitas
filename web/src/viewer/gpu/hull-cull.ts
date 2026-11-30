/**
 * Compact followed hulls drawn indexed and culled (`spec/rendering/md60.md`, 2026-11-29): each hull mesh's corner
 * indices (`gpu/hull-corners.ts`) are kept on the card, and on a frame whose opaque rows were culled a translucent hull's
 * triangles are tested against the frustum and the frame's depth pyramid (`gpu/shader-hull-cull.ts`), its kept triangles
 * listed in their own order and drawn by one indexed indirect draw. A triangle is left out only where every pixel it
 * could cover already holds something strictly nearer, so the picture is the whole draw's. The test is two-phase
 * occlusion culling (Haar and Aaltonen) over a hierarchical depth buffer (Greene et al.), as the rows' is; its use on
 * hull triangles is this project's own construction.
 */
import type { BufferGeometry } from "three";
import type { DrawerContext, Item } from "./drawer-context";
import { GROUP_SIZE } from "./shaders";
import { BLOCK } from "./shader-common";
import { HULL_ARGS, HULL_CULL, HULL_WORDS } from "./shader-hull-cull";
import { htmlBoot } from "../../state/html-boot";

/** One hull item a frame may cull, and its window in the group buffer. */
export interface HullCandidate { item: Item; offset: number }

export interface HullDraws {
  /** Keep `geometry`'s corner indices on the card in place of any before. */
  keepIndices(geometry: BufferGeometry, indices: Uint32Array<ArrayBuffer>): void;
  /** Give back `geometry`'s buffers, once no frame draws it. */
  forget(geometry: BufferGeometry): void;
  /** Forget the last frame's culled lists: called as a frame's encoding starts. */
  startFrame(): void;
  /**
   * Cull the triangles of every candidate that may be culled, against `pyramid` and its `levels`, in one compute pass.
   * @returns whether any was culled
   */
  cull(encoder: GPUCommandEncoder, candidates: readonly HullCandidate[], pyramid: GPUBuffer, levels: GPUBuffer,
    stamps: GPUComputePassTimestampWrites | undefined): boolean;
  /**
   * Draw a surface or line set whose bind group is set: indexed where it is a compact hull (its culled list where this
   * frame made one), else as vertices; only `ranges` (vertex or index ranges) where given.
   */
  draw(into: GPURenderPassEncoder, item: Item, ranges?: readonly { start: number; count: number }[]): void;
  /** Bytes the indices and culled lists take on the card. */
  held(): number;
  dispose(): void;
}

/** A compact hull's indices on the card and, once culled, its list. */
interface HullBuffers { indices: GPUBuffer; triangles: number; culled: GPUBuffer | null }

/** The compute pipelines and their layout, made the first time a hull is culled. */
interface CullPipelines { layout: GPUBindGroupLayout; test: GPUComputePipeline; scan: GPUComputePipeline; scatter: GPUComputePipeline }

/** Bytes of a culled list over `triangles`: the arguments, a count and the verdict words a block, then the indices. */
export function culledBytes(triangles: number): number {
  const blocks = Math.ceil(triangles / BLOCK);
  return 4 * (HULL_ARGS + blocks * (1 + HULL_WORDS) + 3 * triangles);
}

/** The pipelines of the hull test, scan and scatter on `device`. */
function cullPipelinesOn(device: GPUDevice): CullPipelines {
  const C = GPUShaderStage.COMPUTE;
  const read = { buffer: { type: "read-only-storage" as const } };
  const entries: GPUBindGroupLayoutEntry[] = [
    { binding: 0, visibility: C, buffer: { type: "uniform" } }, { binding: 1, visibility: C, buffer: { type: "uniform", hasDynamicOffset: true } },
    ...[3, 4, 5, 6, 7, 8, 9].map((binding) => ({ binding, visibility: C, ...read })),
    { binding: 10, visibility: C, buffer: { type: "uniform" } }, { binding: 11, visibility: C, buffer: { type: "storage" } }];
  const layout = device.createBindGroupLayout({ label: "hull cull", entries });
  const module = device.createShaderModule({ label: "hull cull", code: HULL_CULL });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const of = (entryPoint: string) => device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } });
  return { layout, test: of("hullTest"), scan: of("hullScan"), scatter: of("hullScatter") };
}

/** The hull draws of the drawer `ctx`. */
export function hullDrawsFor(ctx: DrawerContext): HullDraws {
  const device = ctx.device as GPUDevice;
  const buffers = new Map<BufferGeometry, HullBuffers>();
  const culledNow = new Set<Item>();
  let pipelines: CullPipelines | null = null;

  /** The compact hull buffers of `item`, or null where it is not drawn indexed. */
  const compactOf = (item: Item): HullBuffers | null => {
    const geometry = item.geometry;
    if (!geometry || item.kind !== "surfaces") return null;
    const useSites = ctx.value(item.material.uniforms as Record<string, { value: unknown }>, "useSites", 1) >= 0.5;
    return ctx.packingOf(geometry, item.kind, useSites) === 4 ? buffers.get(geometry) ?? null : null;
  };

  /** Whether `item` may be culled against the pyramid: a compact hull, depth tested nearer or equal, read from one frame. */
  const cullable = (item: Item): boolean => {
    const m = item.material;
    return Boolean(compactOf(item)) && m.depthTest && (m.depthFunc === 2 || m.depthFunc === 3);
  };

  /** Encode one hull's test, scan and scatter into `pass`. */
  const cullOne = (pass: GPUComputePassEncoder, made: CullPipelines, { item, offset }: HullCandidate, pyramid: GPUBuffer, levels: GPUBuffer): void => {
    const held = compactOf(item) as HullBuffers;
    const bytes = culledBytes(held.triangles);
    if (!held.culled || held.culled.size < bytes) {
      held.culled?.destroy();
      held.culled = device.createBuffer({ label: "hull culled", size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDEX | GPUBufferUsage.INDIRECT });
    }
    const resources = [ctx.frameBuffer, { buffer: ctx.groupBuffer, size: GROUP_SIZE }, ...ctx.positionsOf(item), ctx.vertexBuffer(item), held.indices, pyramid, levels, held.culled];
    const bindings = [0, 1, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    const group = device.createBindGroup({ layout: made.layout, entries: resources.map((resource, at) =>
      ({ binding: bindings[at], resource: "buffer" in resource ? resource : { buffer: resource } })) });
    const blocks = Math.ceil(held.triangles / BLOCK);
    pass.setBindGroup(0, group, [offset]);
    pass.setPipeline(made.test);
    pass.dispatchWorkgroups(...ctx.workgroups(blocks * BLOCK));
    pass.setPipeline(made.scan);
    pass.dispatchWorkgroups(1);
    pass.setPipeline(made.scatter);
    pass.dispatchWorkgroups(...ctx.workgroups(blocks * BLOCK));
    culledNow.add(item);
  };

  /** Draw `count` vertices or indices from `first`, indexed or not. */
  const drawSpan = (into: GPURenderPassEncoder, indexed: boolean, count: number, first: number): void => {
    if (indexed) into.drawIndexed(count, 1, first);
    else into.draw(count, 1, first);
  };

  return {
    keepIndices(geometry, indices) {
      this.forget(geometry);
      const made = device.createBuffer({ label: "hull indices", size: Math.max(16, indices.byteLength), usage: GPUBufferUsage.STORAGE | GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(made, 0, indices);
      buffers.set(geometry, { indices: made, triangles: indices.length / 3, culled: null });
    },
    forget(geometry) {
      const held = buffers.get(geometry);
      held?.indices.destroy();
      held?.culled?.destroy();
      buffers.delete(geometry);
    },
    startFrame() {
      culledNow.clear();
    },
    cull(encoder, candidates, pyramid, levels, stamps) {
      const chosen = htmlBoot("__CAVITAS_HULL_CULL__") === false ? [] : candidates.filter(({ item }) => cullable(item));
      if (!chosen.length) return false;
      pipelines ??= cullPipelinesOn(device);
      const pass = encoder.beginComputePass({ label: "hull cull", timestampWrites: stamps });
      for (const one of chosen) cullOne(pass, pipelines, one, pyramid, levels);
      pass.end();
      return true;
    },
    draw(into, item, ranges) {
      const held = compactOf(item);
      if (held) into.setIndexBuffer(held.culled && culledNow.has(item) && !ranges ? held.culled : held.indices, "uint32");
      if (held && culledNow.has(item) && !ranges) { into.drawIndexedIndirect(held.culled as GPUBuffer, 0); return; }
      if (!ranges) { drawSpan(into, Boolean(held), item.count, 0); return; }
      // Merged runs of the given ranges, each drawn once.
      let start = -1, end = -1;
      for (const range of ranges) {
        if (range.start === end) { end += range.count; continue; }
        if (end > start) drawSpan(into, Boolean(held), end - start, start);
        start = range.start; end = range.start + range.count;
      }
      if (end > start) drawSpan(into, Boolean(held), end - start, start);
    },
    held() {
      let bytes = 0;
      for (const one of buffers.values()) bytes += one.indices.size + (one.culled?.size ?? 0);
      return bytes;
    },
    dispose() {
      for (const one of buffers.values()) { one.indices.destroy(); one.culled?.destroy(); }
      buffers.clear();
    },
  };
}
