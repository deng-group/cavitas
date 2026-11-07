/**
 * Culling a splatted mesh's quad rows only (`spec/rendering/webgpu.md`, "The splat path").
 *
 * The splat pass lists, each frame, the rows of a splatted mesh that still need a quad (`candidates`, counted in the
 * third word of its counts). This culls those rows alone, with `CULL`'s test, scan and scatter over the list instead
 * of over every row: a row's verdict is still a bit at its row in `flags` (this frame's half cleared first, as no pass
 * visits every row), and the kept rows and those kept now and not last frame are listed as `CULL` lists them, in the
 * list's order rather than in row order, which no picture depends on: the seeds and the fresh rows are already drawn
 * apart. The splat pass sizes the test's and the scatter's dispatches from the count (`sizes` in `gpu/splat-shaders.ts`).
 * An atom's test reads no row, so the rows are not bound: the stage keeps within WebGPU's eight storage buffers.
 */
import { BLOCK, CULL_TESTS, STORED } from "./shaders";

const WORDS = BLOCK / 32;

const LISTED_CULL = STORED + CULL_TESTS + /* wgsl */ `
struct Cull { kind: u32, count: u32, blocks: u32, side: u32, keptAt: u32, freshAt: u32 };
@group(0) @binding(5) var<storage, read_write> flags: array<atomic<u32>>;
@group(0) @binding(6) var<storage, read_write> list: array<u32>;
@group(0) @binding(7) var<storage, read_write> blocks: array<u32>;
@group(0) @binding(8) var<storage, read_write> counts: array<u32, 4>;
@group(0) @binding(10) var<uniform> cull: Cull;
@group(0) @binding(11) var<storage, read> candidates: array<u32>;
@group(0) @binding(12) var<storage, read> splatted: array<u32, 4>;
var<workgroup> local: array<u32, ${BLOCK}>;
var<workgroup> fresh: array<u32, ${BLOCK}>;
fn listed() -> u32 { return splatted[2]; }
fn flagOf(row: u32, now: bool) -> u32 {
  let half = select(1u - cull.side, cull.side, now);
  return (atomicLoad(&flags[half * cull.blocks * ${WORDS}u + (row >> 5u)]) >> (row & 31u)) & 1u;
}
@compute @workgroup_size(${BLOCK}) fn test(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) at: vec3u) {
  let index = at.x * ${BLOCK}u + lane;
  var keep = false;
  var isFresh = false;
  if (index < listed()) {
    let row = candidates[index];
    keep = atomKept(row);
    isFresh = keep && flagOf(row, false) == 0u;
    if (keep) { atomicOr(&flags[cull.side * cull.blocks * ${WORDS}u + (row >> 5u)], 1u << (row & 31u)); }
  }
  local[lane] = select(0u, 1u, keep);
  fresh[lane] = select(0u, 1u, isFresh);
  workgroupBarrier();
  for (var step = ${BLOCK / 2}u; step > 0u; step >>= 1u) {
    if (lane < step) { local[lane] += local[lane + step]; fresh[lane] += fresh[lane + step]; }
    workgroupBarrier();
  }
  if (lane == 0u) { blocks[at.x] = local[0]; blocks[cull.blocks + at.x] = fresh[0]; }
}
@compute @workgroup_size(1) fn scan() {
  var total = 0u;
  var freshTotal = 0u;
  for (var block = 0u; block < (listed() + ${BLOCK - 1}u) / ${BLOCK}u; block += 1u) {
    let count = blocks[block]; blocks[block] = total; total += count;
    let freshCount = blocks[cull.blocks + block]; blocks[cull.blocks + block] = freshTotal; freshTotal += freshCount;
  }
  counts[1] = total;
  counts[2] = freshTotal;
}
@compute @workgroup_size(${BLOCK}) fn scatter(@builtin(local_invocation_index) lane: u32, @builtin(workgroup_id) at: vec3u) {
  let index = at.x * ${BLOCK}u + lane;
  var row = 0u;
  var mine = 0u;
  if (index < listed()) {
    row = candidates[index];
    mine = flagOf(row, true);
  }
  let mineFresh = select(0u, select(0u, 1u, flagOf(row, false) == 0u), mine == 1u);
  local[lane] = mine;
  fresh[lane] = mineFresh;
  workgroupBarrier();
  for (var step = 1u; step < ${BLOCK}u; step <<= 1u) {
    let add = select(0u, local[lane - step], lane >= step);
    let addFresh = select(0u, fresh[lane - step], lane >= step);
    workgroupBarrier();
    local[lane] += add;
    fresh[lane] += addFresh;
    workgroupBarrier();
  }
  if (mine == 1u) { list[cull.keptAt + blocks[at.x] + local[lane] - 1u] = row; }
  if (mineFresh == 1u) { list[cull.freshAt + blocks[cull.blocks + at.x] + fresh[lane] - 1u] = row; }
}
`;

/** What one listed cull reads and writes: `CULL`'s bindings, the splat pass's list and counts, and the dispatch it sized. */
export interface ListedCull {
  readonly offset: number;
  /** Bindings 0 to 10 as `CULL` binds them (frame, group, rows, shapes, pyramid, flags, list, blocks, counts, levels, cull); rows unbound. */
  readonly culling: readonly GPUBuffer[];
  readonly groupSize: number;
  readonly candidates: GPUBuffer;
  readonly splatted: GPUBuffer;
  readonly dispatch: GPUBuffer;
}

export interface ListedCuller {
  /** The three passes for one mesh, into a compute pass already begun; its flags' half for this frame cleared before. */
  cull(pass: GPUComputePassEncoder, job: ListedCull): void;
}

export async function listedCullerFor(device: GPUDevice, moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<ListedCuller> {
  const module = await moduleOf(LISTED_CULL);
  const kinds: [number, GPUBufferBindingLayout["type"]][] = [[0, "uniform"], [1, "uniform"], [3, "read-only-storage"],
    [4, "read-only-storage"], [5, "storage"], [6, "storage"], [7, "storage"], [8, "storage"], [9, "uniform"], [10, "uniform"],
    [11, "read-only-storage"], [12, "read-only-storage"]];
  const layout = device.createBindGroupLayout({ entries: kinds.map(([binding, type]) =>
    ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type, hasDynamicOffset: binding === 1 } })) });
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const [test, scan, scatter] = ["test", "scan", "scatter"].map((entryPoint) =>
    device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } }));
  return {
    cull(pass, job) {
      const buffers = [...job.culling, job.candidates, job.splatted];
      pass.setBindGroup(0, device.createBindGroup({ layout, entries: kinds.map(([binding]) =>
        ({ binding, resource: binding === 1 ? { buffer: buffers[binding], size: job.groupSize } : { buffer: buffers[binding] } })) }), [job.offset]);
      pass.setPipeline(test);
      pass.dispatchWorkgroupsIndirect(job.dispatch, 0);
      pass.setPipeline(scan);
      pass.dispatchWorkgroups(1);
      pass.setPipeline(scatter);
      pass.dispatchWorkgroupsIndirect(job.dispatch, 0);
    },
  };
}
