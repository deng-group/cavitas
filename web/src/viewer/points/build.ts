/**
 * A points source put on the card (`spec/rendering/webgpu.md`, "The points path"): the points' f32 positions, sent
 * straight from the document's column a page at a time, counted into 8 Å tiles, and scattered in tile order. What the
 * card keeps: `pos` (12 bytes a point), `el` (one), `slotOf` (four, where each point went, for the sticks) and
 * `tiles` (eight a tile: its first slot and count). Nothing of it stays on the page.
 */
import { BUILD, MOVE_MOTION, POINTS_BYTES, TILE } from "./wgsl";
import type { PointsSource } from "./source";

/** Points sent in one write: 12 MiB of positions. */
const PAGE = 1 << 20;
/** Bytes written before the queue is let drain, so the browser's staging for them is given back. */
const DRAIN_BYTES = 64 << 20;

export interface PointsCard {
  readonly source: PointsSource;
  readonly pos: GPUBuffer;
  readonly el: GPUBuffer;
  readonly slotOf: GPUBuffer;
  readonly tiles: GPUBuffer;
  /** For a played run, each slot's place in the groups' order and its tile, two u32 (`points/frames.ts`); else null. */
  readonly motion: GPUBuffer | null;
  /** The tile grid: low corner, tiles along each axis, and in all. */
  readonly lower: readonly [number, number, number];
  readonly across: readonly [number, number, number];
  readonly tileCount: number;
  /** Source-space occupancy, measured while the build's tile counts are already mapped. */
  readonly occupancy: { readonly mean: number; readonly maximum: number; readonly nonempty: number };
  readonly bytes: number;
  /** Milliseconds from the first write to the scatter done. */
  readonly uploadMs: number;
  destroy(): void;
}

const roundUp = (bytes: number): number => Math.max(16, Math.ceil(bytes / 16) * 16);

/** The grid the points stand in: its corner a hair below the lowest point, so no point sits on its low face. */
export function gridOf(source: Pick<PointsSource, "lower" | "upper">): { lower: [number, number, number]; across: [number, number, number] } {
  const lower = source.lower.map((value) => (Number.isFinite(value) ? value - 1e-3 : 0)) as [number, number, number];
  const across = source.upper.map((value, axis) =>
    Number.isFinite(value) ? Math.max(1, Math.floor((value - lower[axis]) / TILE) + 1) : 1) as [number, number, number];
  return { lower, across };
}

/** The `Points` words the build passes read: the grid and the number of points. */
function buildUniforms(lower: readonly number[], across: readonly number[], tiles: number, points: number): ArrayBuffer {
  const data = new ArrayBuffer(POINTS_BYTES);
  const floats = new Float32Array(data);
  const words = new Uint32Array(data);
  floats.set([...lower, TILE], 64);
  words.set([...across, tiles], 68);
  words[101] = points;
  return data;
}

/** `source` on `device`, tile by tile: resolves once the scatter is done and the temporary buffers are gone. */
export async function cardOf(device: GPUDevice, source: PointsSource, pipelines: BuildPipelines): Promise<PointsCard> {
  const started = performance.now();
  const U = GPUBufferUsage;
  const { points } = source;
  const { lower, across } = gridOf(source);
  const tileCount = across[0] * across[1] * across[2];
  const uniforms = device.createBuffer({ size: POINTS_BYTES, usage: U.UNIFORM | U.COPY_DST });
  device.queue.writeBuffer(uniforms, 0, buildUniforms(lower, across, tileCount, points));
  const input = device.createBuffer({ size: roundUp(points * 12), usage: U.STORAGE | U.COPY_DST });
  const inputEl = device.createBuffer({ size: roundUp(points), usage: U.STORAGE | U.COPY_DST });
  let written = 0;
  const drain = async (bytes: number): Promise<void> => {
    written += bytes;
    if (written < DRAIN_BYTES) return;
    written = 0;
    await device.queue.onSubmittedWorkDone();
  };
  const staging = new Float32Array(3 * PAGE);
  const elements = new Uint8Array(PAGE);
  for (let start = 0; start < points; start += PAGE) {
    const count = Math.min(PAGE, points - start);
    const column = source.positions;
    const fromSites = Math.max(0, Math.min(count, source.sites - start));
    if (column instanceof Float32Array && fromSites === count) {
      device.queue.writeBuffer(input, start * 12, column.buffer, column.byteOffset + start * 12, count * 12);
    } else {
      for (let at = 0; at < fromSites * 3; at += 1) staging[at] = column[3 * start + at];
      const extraFrom = Math.max(0, start - source.sites);
      const extraTo = Math.max(0, start + count - source.sites);
      if (extraTo > extraFrom) staging.set(source.extra.places.subarray(3 * extraFrom, 3 * extraTo), 3 * fromSites);
      device.queue.writeBuffer(input, start * 12, staging, 0, count * 3);
    }
    for (let at = 0; at < count; at += 1) {
      const point = start + at;
      elements[at] = point < source.sites ? source.symbolOf[point] : source.extra.elements[point - source.sites];
    }
    device.queue.writeBuffer(inputEl, start, elements, 0, Math.ceil(count / 4) * 4);
    await drain(count * 13);
  }
  const counts = device.createBuffer({ size: roundUp(tileCount * 4), usage: U.STORAGE | U.COPY_SRC | U.COPY_DST });
  const firsts = device.createBuffer({ size: roundUp(tileCount * 4), usage: U.STORAGE | U.COPY_DST });
  const pos = device.createBuffer({ size: roundUp(points * 12), usage: U.STORAGE | U.COPY_DST });
  const el = device.createBuffer({ size: roundUp(points), usage: U.STORAGE });
  const slotOf = device.createBuffer({ size: roundUp(points * 4), usage: U.STORAGE });
  const moved = device.createBuffer({ size: roundUp(source.moved.sites.length * 16), usage: U.STORAGE | U.COPY_DST });
  if (source.moved.sites.length) {
    const places = new Float32Array(4 * source.moved.sites.length);
    const sites = new Uint32Array(places.buffer);
    source.moved.sites.forEach((site, at) => {
      places.set(source.moved.places.subarray(3 * at, 3 * at + 3), 4 * at);
      sites[4 * at + 3] = site;
    });
    device.queue.writeBuffer(moved, 0, places);
  }
  const group = device.createBindGroup({ layout: pipelines.layout, entries: [uniforms, input, inputEl, counts, firsts, pos, el, slotOf, moved]
    .map((buffer, binding) => ({ binding, resource: { buffer } })) });
  const run = (pipeline: GPUComputePipeline, count: number) => {
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    const groups = Math.ceil(Math.max(1, count) / 64);
    pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
    pass.end();
    return encoder;
  };
  const counting = source.moved.sites.length ? [run(pipelines.relocate, source.moved.sites.length).finish()] : [];
  const readBack = device.createBuffer({ size: roundUp(tileCount * 4), usage: U.MAP_READ | U.COPY_DST });
  const encoder = run(pipelines.count, points);
  encoder.copyBufferToBuffer(counts, 0, readBack, 0, roundUp(tileCount * 4));
  encoder.clearBuffer(counts);
  device.queue.submit([...counting, encoder.finish()]);
  await readBack.mapAsync(GPUMapMode.READ);
  const counted = new Uint32Array(readBack.getMappedRange(), 0, tileCount);
  const starts = new Uint32Array(tileCount);
  const table = new Uint32Array(2 * tileCount);
  let first = 0;
  let nonempty = 0, maximum = 0;
  for (let tile = 0; tile < tileCount; tile += 1) {
    starts[tile] = first;
    table[2 * tile] = first;
    table[2 * tile + 1] = counted[tile];
    first += counted[tile];
    if (counted[tile]) nonempty += 1;
    maximum = Math.max(maximum, counted[tile]);
  }
  readBack.unmap();
  readBack.destroy();
  device.queue.writeBuffer(firsts, 0, starts);
  const tiles = device.createBuffer({ size: roundUp(tileCount * 8), usage: U.STORAGE | U.COPY_DST });
  device.queue.writeBuffer(tiles, 0, table);
  device.queue.submit([run(pipelines.scatter, points).finish()]);
  await device.queue.onSubmittedWorkDone();
  // A played run's motion map, sent a page at a time into the positions' input, which the scatter is done with, and
  // moved to each point's slot: no buffer more than the map itself.
  let motion: GPUBuffer | null = null;
  if (source.motion) {
    const { place, tileOf } = source.motion;
    motion = device.createBuffer({ size: roundUp(points * 8), usage: U.STORAGE });
    const pairs = new Uint32Array(2 * PAGE);
    for (let start = 0; start < points; start += PAGE) {
      const count = Math.min(PAGE, points - start);
      for (let at = 0; at < count; at += 1) {
        pairs[2 * at] = place[start + at];
        pairs[2 * at + 1] = tileOf[start + at];
      }
      device.queue.writeBuffer(input, start * 8, pairs, 0, 2 * count);
      await drain(count * 8);
    }
    const moving = device.createBindGroup({ layout: pipelines.motionLayout, entries: [uniforms, input, slotOf, motion]
      .map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipelines.moveMotion);
    pass.setBindGroup(0, moving);
    const groups = Math.ceil(Math.max(1, points) / 64);
    pass.dispatchWorkgroups(Math.min(groups, 65535), Math.ceil(groups / 65535));
    pass.end();
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();
  }
  for (const buffer of [uniforms, input, inputEl, counts, firsts, moved]) buffer.destroy();
  const bytes = pos.size + el.size + slotOf.size + tiles.size + (motion?.size ?? 0);
  return {
    source, pos, el, slotOf, tiles, motion, lower, across, tileCount, bytes,
    occupancy: { mean: nonempty ? first / nonempty : 0, maximum, nonempty },
    uploadMs: performance.now() - started,
    destroy() {
      for (const buffer of [pos, el, slotOf, tiles, motion]) buffer?.destroy();
    },
  };
}

export interface BuildPipelines {
  readonly layout: GPUBindGroupLayout;
  readonly relocate: GPUComputePipeline;
  readonly count: GPUComputePipeline;
  readonly scatter: GPUComputePipeline;
  readonly motionLayout: GPUBindGroupLayout;
  readonly moveMotion: GPUComputePipeline;
}

/** The build's pipelines on `device`. */
export async function buildPipelines(device: GPUDevice, moduleOf: (code: string) => Promise<GPUShaderModule>): Promise<BuildPipelines> {
  const C = GPUShaderStage.COMPUTE;
  const kinds: GPUBufferBindingType[] = ["uniform", "storage", "read-only-storage", "storage", "read-only-storage", "storage", "storage", "storage",
    "read-only-storage"];
  const layout = device.createBindGroupLayout({ entries: kinds.map((type, binding) => ({ binding, visibility: C, buffer: { type } })) });
  const [module, motionModule] = await Promise.all([moduleOf(BUILD), moduleOf(MOVE_MOTION)]);
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const of = (entryPoint: string) => device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } });
  const motionKinds: GPUBufferBindingType[] = ["uniform", "read-only-storage", "read-only-storage", "storage"];
  const motionLayout = device.createBindGroupLayout({ entries: motionKinds.map((type, binding) => ({ binding, visibility: C, buffer: { type } })) });
  const moveMotion = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [motionLayout] }),
    compute: { module: motionModule, entryPoint: "moveMotion" } });
  return { layout, relocate: of("relocate"), count: of("count"), scatter: of("scatter"), motionLayout, moveMotion };
}
