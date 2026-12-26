/**
 * The occluder grid of `wgsl-occlude.ts` on the card: one per drawn target size, cleared, written by the listed atoms
 * and gathered each frame, then read to mark the atoms hidden behind it and, as they are listed, to leave out the sticks.
 */
import { LEVELS } from "../gpu/shader-common";
import { DISPATCH_AT } from "./wgsl-frame";
import { valuedOcclude } from "./wgsl-values";
import { BLOCK_CELLS, CELL, CULL_ATOMS, GATHER, HEADER, OCCLUDE, RECORDS, ZERO } from "./wgsl-occlude";

export interface OccluderPass {
  /** Size the grid for the frame's target, before the pass `run` records into. */
  fit(target: { width: number; height: number }): void;
  /** Clear the grid, then mark the listed quad atoms hidden behind the atoms in front of them, at the radii the looks bound at group 1 give them where `looks` is their layout. */
  run(pass: GPUComputePassEncoder, buffers: OccluderBuffers, points: number, looks?: GPUBindGroupLayout): void;
  /** The grid's farthest bounds and its levels, as `GRID_READ` binds them, once `run` is recorded. */
  readonly near: GPUBuffer;
  readonly grid: GPUBuffer;
  readonly bytes: number;
  destroy(): void;
}

/** The frame's uniforms and the card's buffers the passes read. */
export interface OccluderBuffers {
  frame: GPUBuffer; group: GPUBuffer; groupOffset: number; groupSize: number; uniforms: GPUBuffer;
  pos: GPUBuffer; el: GPUBuffer; lists: GPUBuffer; counters: GPUBuffer; frames: GPUBuffer; motion: GPUBuffer;
}

export async function occluderPass(device: GPUDevice, moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<OccluderPass> {
  const C = GPUShaderStage.COMPUTE;
  const U = GPUBufferUsage;
  const layoutOf = (entries: [number, GPUBufferBindingType, boolean?][]) => device.createBindGroupLayout({
    entries: entries.map(([binding, type, dynamic]) => ({ binding, visibility: C, buffer: { type, hasDynamicOffset: Boolean(dynamic) } })),
  });
  const head: [number, GPUBufferBindingType, boolean?][] = [[0, "uniform"], [1, "uniform", true], [2, "uniform"], [3, "read-only-storage"],
    [4, "read-only-storage"], [6, "read-only-storage"], [8, "read-only-storage"], [9, "read-only-storage"], [11, "uniform"]];
  const writeLayout = layoutOf([...head, [5, "read-only-storage"], [7, "storage"], [10, "storage"]]);
  const gatherLayout = layoutOf([[0, "read-only-storage"], [1, "storage"], [2, "uniform"]]);
  const zeroLayout = layoutOf([[0, "storage"], [1, "storage"], [2, "uniform"]]);
  const cullLayout = layoutOf([[0, "uniform"], [1, "uniform", true], [2, "uniform"], [5, "storage"], [6, "read-only-storage"],
    [10, "read-only-storage"], [11, "uniform"], [12, "read-only-storage"]]);
  const [writeModule, gatherModule, cullModule, zeroModule] = await Promise.all([moduleOf(OCCLUDE), moduleOf(GATHER), moduleOf(CULL_ATOMS),
    moduleOf(ZERO)]);
  const pipeline = (layout: GPUBindGroupLayout, module: GPUShaderModule, entryPoint: string) => device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint } });
  const occlude = pipeline(writeLayout, writeModule, "occlude");
  let sizedByLooks: GPUComputePipeline | null = null;
  const occludeOver = (looks: GPUBindGroupLayout): GPUComputePipeline => (sizedByLooks ??= device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [writeLayout, looks] }),
    compute: { module: device.createShaderModule({ code: valuedOcclude(OCCLUDE) }), entryPoint: "occlude" } }));
  const gather = pipeline(gatherLayout, gatherModule, "gather");
  const cull = pipeline(cullLayout, cullModule, "cullAtoms");
  const zero = pipeline(zeroLayout, zeroModule, "zero");
  const grid = device.createBuffer({ size: LEVELS * 16, usage: U.UNIFORM | U.COPY_DST });
  // Two buffers of bounds used in turn: a frame's sticks read theirs while drawn, so the next frame's pass writes the other
  // and need not wait for that draw.
  let sized: { width: number; height: number; levels: [number, number, number][]; occ: GPUBuffer; nears: GPUBuffer[]; turn: number } | null = null;
  const unsized = device.createBuffer({ size: 16, usage: U.STORAGE });
  let records: GPUBuffer | null = null;
  const drop = () => {
    sized?.occ.destroy();
    sized?.nears.forEach((buffer) => buffer.destroy());
    sized = null;
  };
  return {
    fit(target) {
      const width = Math.ceil(target.width), height = Math.ceil(target.height);
      if (!sized || sized.width !== width || sized.height !== height) {
        drop();
        const levels: [number, number, number][] = [];
        const table = new Uint32Array(LEVELS * 4);
        let total = HEADER;
        for (let w = Math.ceil(width / CELL), h = Math.ceil(height / CELL); levels.length < LEVELS; w = Math.ceil(w / 2), h = Math.ceil(h / 2)) {
          table.set([w, h, total, 0], levels.length * 4);
          levels.push([w, h, total]);
          total += w * h;
          if (w === 1 && h === 1) break;
        }
        table[3] = levels.length;
        device.queue.writeBuffer(grid, 0, table);
        sized = { width, height, levels,
          occ: device.createBuffer({ size: Math.max(16, total * 4), usage: U.STORAGE | U.COPY_DST }),
          nears: [0, 1].map(() => device.createBuffer({ size: Math.max(16, total * 4), usage: U.STORAGE | U.COPY_DST })), turn: 0 };
      }
    },
    run(pass, b, points, looks) {
      if (!sized) return;
      sized.turn = 1 - sized.turn;
      const near = sized.nears[sized.turn];
      const recorded = Math.max(1, Math.min(points, RECORDS));
      if (!records || records.size < recorded * 16) {
        records?.destroy();
        records = device.createBuffer({ size: recorded * 16, usage: U.STORAGE });
      }
      pass.setPipeline(zero);
      pass.setBindGroup(0, device.createBindGroup({ layout: zeroLayout, entries: [sized.occ, near, grid]
        .map((buffer, binding) => ({ binding, resource: { buffer } })) }));
      const words = Math.ceil(sized.occ.size / 4 / 256);
      pass.dispatchWorkgroups(Math.min(words, 65535), Math.ceil(words / 65535));
      const read = [b.frame, b.group, b.uniforms, b.pos, b.el, b.counters, b.frames, b.motion, grid];
      const headAt = [0, 1, 2, 3, 4, 6, 8, 9, 11];
      const entries = (more: [number, GPUBuffer][]) => [...read.map((buffer, at) => [headAt[at], buffer] as [number, GPUBuffer]), ...more]
        .map(([binding, buffer]) => ({ binding, resource: binding === 1 ? { buffer, size: b.groupSize } : { buffer } }));
      pass.setPipeline(looks ? occludeOver(looks) : occlude);
      pass.setBindGroup(0, device.createBindGroup({ layout: writeLayout, entries: entries([[5, b.lists], [7, sized.occ], [10, records]]) }), [b.groupOffset]);
      pass.dispatchWorkgroupsIndirect(b.counters, DISPATCH_AT);
      const [w, h] = sized.levels[0];
      pass.setPipeline(gather);
      pass.setBindGroup(0, device.createBindGroup({ layout: gatherLayout, entries: [sized.occ, near, grid]
        .map((buffer, binding) => ({ binding, resource: { buffer } })) }));
      pass.dispatchWorkgroups(Math.ceil(w / BLOCK_CELLS), Math.ceil(h / BLOCK_CELLS));
      pass.setPipeline(cull);
      pass.setBindGroup(0, device.createBindGroup({ layout: cullLayout, entries: ([[0, b.frame], [1, b.group], [2, b.uniforms], [5, b.lists], [6, b.counters],
        [10, near], [11, grid], [12, records]] as [number, GPUBuffer][])
        .map(([binding, buffer]) => ({ binding, resource: binding === 1 ? { buffer, size: b.groupSize } : { buffer } })) }), [b.groupOffset]);
      pass.dispatchWorkgroupsIndirect(b.counters, DISPATCH_AT);
    },
    get near() { return sized ? sized.nears[sized.turn] : unsized; },
    grid,
    get bytes() { return (sized ? sized.occ.size + 2 * sized.nears[0].size : 0) + (records?.size ?? 0); },
    destroy() {
      drop();
      records?.destroy();
      grid.destroy();
      unsized.destroy();
    },
  };
}
