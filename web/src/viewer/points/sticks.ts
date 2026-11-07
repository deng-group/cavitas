/**
 * The points path's sticks on the card (`spec/rendering/webgpu.md`, "The points path"): put there the first time a
 * frame's stick radius reaches the size rule, eight bytes a stick, from the bond columns a page at a time; listed and
 * drawn each frame they show.
 */
import { bondsOf } from "../../document/bonds";
import type { PointsCard } from "./build";
import { STICK_DRAW, STICK_LIST, STRETCHED_BIT } from "./wgsl-sticks";
import { STICKS_AT } from "./wgsl-frame";

/** Bonds read into one write. */
const PAGE = 1 << 20;

export interface SticksPipelines {
  readonly listLayout: GPUBindGroupLayout;
  readonly drawLayout: GPUBindGroupLayout;
  readonly list: GPUComputePipeline;
  /** As `list`, leaving out the sticks hidden behind the atoms' occluder grid. */
  readonly listShown: GPUComputePipeline;
  readonly module: GPUShaderModule;
  readonly draws: Map<string, GPURenderPipeline>;
}

/** A bind group of the frame's uniforms, `buffers`, the run's frames and motion, then `after`. */
type Group = (layout: GPUBindGroupLayout, buffers: GPUBuffer[], after?: GPUBuffer[]) => GPUBindGroup;

/** The occluder grid (`occlude.ts`) the listing reads, and whether it holds this frame's atoms. */
export interface Occluders { readonly near: GPUBuffer; readonly grid: GPUBuffer; readonly built: boolean }

export interface Sticks {
  readonly count: number;
  readonly bytes: number;
  list(pass: GPUComputePassEncoder, group: Group, offset: number, counters: GPUBuffer, occluders: Occluders): void;
  /** Draw the listed sticks; where `occluders` holds this frame's atoms, a fragment behind them is left before its solve. */
  draw(pass: GPURenderPassEncoder, group: Group, offset: number, counters: GPUBuffer, depthFormat: GPUTextureFormat, format: GPUTextureFormat,
    samples: number, occluders: Occluders): void;
  destroy(): void;
}

export async function sticksPipelines(device: GPUDevice, moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<SticksPipelines> {
  const C = GPUShaderStage.COMPUTE, V = GPUShaderStage.VERTEX, VF = V | GPUShaderStage.FRAGMENT;
  const layoutOf = (entries: [number, GPUBufferBindingType, boolean?][]) => device.createBindGroupLayout({
    entries: entries.map(([visibility, type, dynamic], binding) => ({ binding, visibility, buffer: { type, hasDynamicOffset: Boolean(dynamic) } })),
  });
  const listLayout = layoutOf([[C, "uniform"], [C, "uniform", true], [C, "uniform"], [C, "read-only-storage"], [C, "read-only-storage"],
    [C, "read-only-storage"], [C, "read-only-storage"], [C, "storage"], [C, "storage"], [C, "read-only-storage"], [C, "read-only-storage"],
    [C, "uniform"]]);
  const drawLayout = layoutOf([[VF, "uniform"], [VF, "uniform", true], [VF, "uniform"], [VF, "read-only-storage"], [VF, "read-only-storage"],
    [V, "read-only-storage"], [V, "read-only-storage"], [V, "read-only-storage"], [VF, "read-only-storage"], [VF, "read-only-storage"],
    [GPUShaderStage.FRAGMENT, "read-only-storage"], [GPUShaderStage.FRAGMENT, "uniform"]]);
  const [listModule, module] = await Promise.all([moduleOf(STICK_LIST), moduleOf(STICK_DRAW)]);
  const listing = (occluded: boolean) => device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [listLayout] }),
    compute: { module: listModule, entryPoint: "listSticks", constants: { OCCLUDED: occluded ? 1 : 0 } } });
  return { listLayout, drawLayout, list: listing(false), listShown: listing(true), module, draws: new Map() };
}

/**
 * The sticks of `card`'s source on the card: the cell's bonds between two sites standing in the stored cell, then
 * the source's own `links`, each a pair of points with the stretched flag in the first's top bit.
 */
export function sticksOn(device: GPUDevice, card: PointsCard, pipelines: SticksPipelines): Sticks {
  const U = GPUBufferUsage;
  const source = card.source;
  const bonds = bondsOf(source.document);
  // Counted first, so the pairs are written once, straight into a buffer of exactly their size (a stick is one of them
  // wherever the shaders ask `arrayLength`), with no second copy of them on the card while they are sent.
  const drawn = (bond: number): boolean => {
    const start = bonds.start(bond), end = bonds.end(bond);
    return start !== end && !source.isMoved(start) && !source.isMoved(end);
  };
  let cellSticks = 0;
  for (let bond = 0; bond < bonds.inCell; bond += 1) if (drawn(bond)) cellSticks += 1;
  const count = cellSticks + source.links.length / 2;
  const pairs = device.createBuffer({ size: Math.max(8, count * 8), usage: U.STORAGE | U.COPY_DST });
  const page = new Uint32Array(2 * PAGE);
  let sent = 0;
  let filled = 0;
  const flush = () => {
    if (!filled) return;
    device.queue.writeBuffer(pairs, sent * 8, page, 0, 2 * filled);
    sent += filled;
    filled = 0;
  };
  for (let bond = 0; bond < bonds.inCell; bond += 1) {
    if (!drawn(bond)) continue;
    page[2 * filled] = bonds.start(bond) | (bonds.strain(bond) > source.stretchedOver ? STRETCHED_BIT : 0);
    page[2 * filled + 1] = bonds.end(bond);
    if (++filled === PAGE) flush();
  }
  flush();
  if (source.links.length) device.queue.writeBuffer(pairs, sent * 8, source.links as Uint32Array<ArrayBuffer>);
  const listed = device.createBuffer({ size: Math.max(16, count * 4), usage: U.STORAGE });
  return {
    count,
    bytes: pairs.size + listed.size,
    list(pass, group, offset, counters, occluders) {
      if (!count) return;
      const made = group(pipelines.listLayout, [card.pos, occluders.near, pairs, card.slotOf, counters, listed], [occluders.grid]);
      pass.setPipeline(occluders.built ? pipelines.listShown : pipelines.list);
      pass.setBindGroup(0, made, [offset]);
      const groups = Math.ceil(count / 64);
      pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
    },
    draw(pass, group, offset, counters, depthFormat, format, samples, occluders) {
      if (!count) return;
      const key = `${depthFormat} ${format} ${samples} ${occluders.built}`;
      let pipeline = pipelines.draws.get(key);
      if (!pipeline) {
        pipeline = device.createRenderPipeline({
          layout: device.createPipelineLayout({ bindGroupLayouts: [pipelines.drawLayout] }),
          vertex: { module: pipelines.module, entryPoint: "stickVertex" },
          fragment: { module: pipelines.module, entryPoint: "stickFragment", targets: [{ format }], constants: { PROBE: occluders.built ? 1 : 0 } },
          primitive: { topology: "triangle-strip" },
          depthStencil: { format: depthFormat, depthWriteEnabled: true, depthCompare: "less-equal" },
          multisample: { count: samples },
        });
        pipelines.draws.set(key, pipeline);
      }
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group(pipelines.drawLayout, [card.pos, card.el, pairs, card.slotOf, listed], [occluders.near, occluders.grid]), [offset]);
      pass.drawIndirect(counters, STICKS_AT);
    },
    destroy() {
      pairs.destroy();
      listed.destroy();
    },
  };
}
