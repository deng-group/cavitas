import type { RegionGridDocument } from "../../types";
import { blockValues } from "../../document/codec";
import { yieldPage } from "../../lib/yield-page";
import { browserGpu } from "../gpu/backend-choice";

/**
 * A frame's region grid turned into the field the region layer marches (`region-layer.ts`), made once per grid.
 *
 * `R` is how far inside some region a point is (the labelled points smoothed by two passes of a [1, 2, 1] / 4 kernel
 * along each axis, about one grid step of Gaussian, at least `LABELLED` on a labelled point), `G` its region number
 * (low byte; an unlabelled point takes a labelled neighbour's along the axes, for the edge), `B` how much of its own
 * neighbourhood its region holds (a [1, 2, 1] kernel over the 27 cells around it), `A` 255.
 *
 * Playing a sequence the first time needs each frame's field, and a large grid costs a frame or more of the page's
 * time to build. So a field is made ahead of the frame that needs it (`prepareField`): on the GPU by a WebGPU compute
 * pass where the browser has one, otherwise on the page in slices that give input and drawing a turn between them. A
 * frame reached before its field is ready builds it at once (`fieldOf`), so the picture is never wrong, only late.
 * A grid over `FIELD_POINTS` is drawn coarsened (`drawnLabels`), and the fields kept are bounded by `FIELD_BYTES`.
 */

/** A point of a small region (`SMALL_REGION`) counts at least this far inside, so a region one grid step wide is still drawn. A larger region is the smoothed labels alone: held to this floor, every labelled point at a convex step of an oblique wall stood out of the smooth surface as a stair. */
export const LABELLED = 0.6;
/** How long one slice of a field built on the page runs before the page gets a turn. */
const SLICE_MS = 6;
/**
 * The most grid points a frame's field is drawn from. A larger grid is coarsened by a whole factor along every axis
 * first, each coarse cell taking the label most of its fine cells carry (empty counting as a label), so a large
 * structure's regions cost the page and the card a bounded amount whatever its grid (`spec/rendering/cavities.md`).
 */
export const FIELD_POINTS = 1_000_000;
/**
 * The bytes of fields kept; the least recently used go first once past it (a field is 4 bytes a point). Playing needs the frames around
 * the playhead (three for the time smoothing, four for a step, `FIELDS_AHEAD` made ahead), which is 24 frames of the largest field
 * (`FIELD_POINTS`); a frame left behind is made again, on the card where there is one, if it is played again.
 */
export const FIELD_BYTES = 96 * 2 ** 20;

/** Values kept per grid up to a byte budget, the least recently used let go first. */
class Kept<V> {
  private readonly held = new Map<RegionGridDocument, { value: V; bytes: number }>();
  private total = 0;
  constructor(private readonly budget: number) {}

  get(grid: RegionGridDocument): V | undefined {
    const entry = this.held.get(grid);
    if (!entry) return undefined;
    this.held.delete(grid);
    this.held.set(grid, entry);
    return entry.value;
  }

  has(grid: RegionGridDocument): boolean {
    return this.held.has(grid);
  }

  set(grid: RegionGridDocument, value: V, bytes: number): V {
    const old = this.held.get(grid);
    if (old) { this.total -= old.bytes; this.held.delete(grid); }
    this.held.set(grid, { value, bytes });
    this.total += bytes;
    for (const [other, entry] of this.held) {
      if (this.total <= this.budget || other === grid) break;
      this.held.delete(other);
      this.total -= entry.bytes;
    }
    return value;
  }
}

const fields = new Kept<Uint8Array>(FIELD_BYTES);
/** The labels a field is drawn from, and per label whether its region is small (`SMALL_REGION`), counted before the needles are cut. */
interface Drawn { labels: Uint8Array | Uint16Array; shape: [number, number, number]; small: Uint32Array }
/** A frame's drawn labels are a byte a point where its field is four, so they are kept for at least as many frames. */
const coarse = new Kept<Drawn>(FIELD_BYTES / 2);

/** How many fine cells along each axis make one cell of the drawn field. */
export function coarsening(grid: RegionGridDocument): number {
  const [n0, n1, n2] = grid.grid;
  return Math.max(1, Math.ceil(Math.cbrt((n0 * n1 * n2) / FIELD_POINTS)));
}

/** The grid the field is drawn on: the region grid's own, or its coarsened one. */
export function fieldShape(grid: RegionGridDocument): [number, number, number] {
  const factor = coarsening(grid);
  const [n0, n1, n2] = grid.grid;
  return [Math.ceil(n0 / factor), Math.ceil(n1 / factor), Math.ceil(n2 / factor)];
}

/**
 * A labelled cell with fewer than this many of its 26 neighbours in its own region is a needle, a one-cell fin or a
 * sharp corner, and is drawn empty: a cell on a flat face of a region has 17, one on the edge of a one-cell-thick sheet
 * 5, a needle 2. A region under `SMALL_REGION` cells is left whole.
 */
export const SPIKE_NEIGHBOURS = 8;
/** A region of fewer cells than this is left whole, so a cavity barely wider than the probe still shows. */
const SMALL_REGION = 27;

/**
 * The labels on the drawn grid: the region grid's, or each coarse cell's majority label, with needles and one-cell fins
 * cut away (`SPIKE_NEIGHBOURS`; an MD run's regions drew teeth and fins along their edges). Drawing only: the volume reported for
 * a region is the search's.
 */
export function drawnLabels(grid: RegionGridDocument): Drawn {
  const build = drawnSteps(grid);
  let step = build.next();
  while (!step.done) step = build.next();
  return step.value;
}

function* drawnSteps(grid: RegionGridDocument): Generator<void, Drawn> {
  const known = coarse.get(grid);
  if (known) return known;
  const { labels, shape } = yield* coarsening_(grid);
  const made = { labels: yield* withoutSpikes(labels, shape), shape, small: smallRegions(labels) };
  return coarse.set(grid, made, made.labels.byteLength + made.small.byteLength);
}

/**
 * The labels on the drawn grid before the needles are cut, for the compute passes that cut them on the card; made in
 * slices of `SLICE_MS`, so coarsening a large grid never holds the page. Read once, by the field it is made for, so not kept.
 */
async function coarseLabels(grid: RegionGridDocument): Promise<{ labels: Uint8Array | Uint16Array; shape: [number, number, number] }> {
  const build = coarsening_(grid);
  for (;;) {
    const began = performance.now();
    let step = build.next();
    while (!step.done && performance.now() - began < SLICE_MS) step = build.next();
    if (step.done) return step.value;
    await yieldPage();
  }
}

/** Per label, whether its region is small enough to be left whole (`SMALL_REGION`), as 1 or 0. */
function smallRegions(labels: Uint8Array | Uint16Array): Uint32Array<ArrayBuffer> {
  const sizes = new Uint32Array(labels instanceof Uint16Array ? 65536 : 256);
  for (const label of labels) sizes[label] += 1;
  const small = new Uint32Array(sizes.length);
  for (let label = 1; label < sizes.length; label += 1) small[label] = sizes[label] < SMALL_REGION ? 1 : 0;
  return small;
}

function* withoutSpikes(labels: Uint8Array | Uint16Array, [n0, n1, n2]: [number, number, number]): Generator<void, Uint8Array | Uint16Array> {
  const kept = labels.slice();
  const small = smallRegions(labels);
  for (let i = 0; i < n0; i += 1) for (let j = 0; j < n1; j += 1) for (let k = 0; k < n2; k += 1) {
    const at = (i * n1 + j) * n2 + k;
    const label = labels[at];
    if (label && !small[label]) {
      let same = 0;
      for (let a = -1; a <= 1; a += 1) {
        const ia = ((i + a + n0) % n0) * n1;
        for (let b = -1; b <= 1; b += 1) {
          const jb = (ia + ((j + b + n1) % n1)) * n2;
          for (let c = -1; c <= 1; c += 1) if ((a || b || c) && labels[jb + ((k + c + n2) % n2)] === label) same += 1;
        }
      }
      if (same < SPIKE_NEIGHBOURS) kept[at] = 0;
    }
    if ((k & 63) === 63) yield;
  }
  return kept;
}

/** The coarsened labels, pausing every so often so a caller can give the page a turn between slices. */
function* coarsening_(grid: RegionGridDocument): Generator<void, { labels: Uint8Array | Uint16Array; shape: [number, number, number] }> {
  const factor = coarsening(grid);
  const fine = blockValues(grid) as Uint8Array | Uint16Array;
  if (factor === 1) return { labels: fine, shape: [...grid.grid] as [number, number, number] };
  const [n0, n1, n2] = grid.grid;
  const shape = fieldShape(grid);
  const [m0, m1, m2] = shape;
  const labels = new (fine instanceof Uint16Array ? Uint16Array : Uint8Array)(m0 * m1 * m2);
  const block = new Uint32Array(factor ** 3);
  for (let a = 0; a < m0; a += 1) for (let b = 0; b < m1; b += 1) for (let c = 0; c < m2; c += 1) {
    let filled = 0;
    for (let i = a * factor; i < Math.min(n0, (a + 1) * factor); i += 1) {
      for (let j = b * factor; j < Math.min(n1, (b + 1) * factor); j += 1) {
        const row = (i * n1 + j) * n2;
        for (let k = c * factor; k < Math.min(n2, (c + 1) * factor); k += 1) block[filled++] = fine[row + k];
      }
    }
    // The label most of the block's cells carry, the larger label on a tie, by counting within the block itself.
    let best = 0, most = -1;
    for (let x = 0; x < filled; x += 1) {
      const label = block[x];
      if (label === best && most >= 0) continue;
      let count = 0;
      for (let y = 0; y < filled; y += 1) if (block[y] === label) count += 1;
      if (count > most || (count === most && label > best)) { best = label; most = count; }
    }
    labels[(a * m1 + b) * m2 + c] = best;
    if ((c & 63) === 63) yield;
  }
  return { labels, shape };
}

function remember(grid: RegionGridDocument, field: Uint8Array): Uint8Array {
  return fields.set(grid, field, field.byteLength);
}
const pending = new WeakMap<RegionGridDocument, Promise<Uint8Array>>();

/** The field of `grid`, built now if it is not ready. */
export function fieldOf(grid: RegionGridDocument): Uint8Array {
  const known = fields.get(grid);
  if (known) return known;
  const build = buildField(grid);
  let step = build.next();
  while (!step.done) step = build.next();
  return remember(grid, step.value);
}

/** Whether `grid`'s field is made. */
export function fieldReady(grid: RegionGridDocument): boolean {
  return fields.has(grid);
}

/** Make `grid`'s field ahead of need, off the page's frame where the browser allows. */
export function prepareField(grid: RegionGridDocument): Promise<Uint8Array> {
  const known = fields.get(grid);
  if (known) return Promise.resolve(known);
  let made = pending.get(grid);
  if (made) return made;
  made = (async () => {
    const field = (await gpuField(grid).catch(() => null)) ?? (await slicedField(grid));
    const raced = fields.get(grid);
    if (raced) return raced;
    return remember(grid, field);
  })().finally(() => pending.delete(grid));
  pending.set(grid, made);
  return made;
}

async function slicedField(grid: RegionGridDocument): Promise<Uint8Array> {
  const build = buildField(grid);
  for (;;) {
    const began = performance.now();
    let step = build.next();
    while (!step.done && performance.now() - began < SLICE_MS) step = build.next();
    if (step.done) return step.value;
    const ready = fields.get(grid);
    if (ready) return ready;
    await yieldPage();
  }
}

/** The CPU build, pausing (yielding) every few thousand points so a caller can slice it. */
function* buildField(grid: RegionGridDocument): Generator<void, Uint8Array> {
  const { labels, shape, small } = yield* drawnSteps(grid);
  const [n0, n1, n2] = shape;
  const size = n0 * n1 * n2;
  const every = 1 << 15;
  let inside = new Float32Array(size);
  for (let at = 0; at < size; at += 1) inside[at] = labels[at] ? 1 : 0;
  const strides = [n1 * n2, n2, 1];
  const counts = [n0, n1, n2];
  let next = new Float32Array(size);
  for (let axis = 0; axis < 6; axis += 1) {
    const stride = strides[axis % 3];
    const count = counts[axis % 3];
    for (let at = 0; at < size; at += 1) {
      const place = Math.floor(at / stride) % count;
      const below = place === 0 ? at + (count - 1) * stride : at - stride;
      const above = place === count - 1 ? at - (count - 1) * stride : at + stride;
      next[at] = 0.25 * inside[below] + 0.5 * inside[at] + 0.25 * inside[above];
      if ((at & (every - 1)) === every - 1) yield;
    }
    [inside, next] = [next, inside];
  }
  const field = new Uint8Array(4 * size);
  const weight = [1, 2, 1];
  for (let at = 0; at < size; at += 1) {
    let label = labels[at];
    if (!label) {
      for (let axis = 0; axis < 3 && !label; axis += 1) {
        const place = Math.floor(at / strides[axis]) % counts[axis];
        label = labels[place === 0 ? at + (counts[axis]-1)*strides[axis] : at-strides[axis]];
        if (!label) label = labels[place === counts[axis]-1 ? at-(counts[axis]-1)*strides[axis] : at+strides[axis]];
      }
    }
    field[4 * at] = label ? Math.round(255 * Math.max(inside[at], small[labels[at]] ? LABELLED : 0)) : 0;
    field[4 * at + 1] = label & 255;
    let own = 0;
    if (label) {
      const i = Math.floor(at / strides[0]), j = Math.floor(at / strides[1]) % n1, k = at % n2;
      for (let a = -1; a <= 1; a += 1) {
        const ia = ((i + a + n0) % n0) * strides[0];
        for (let b = -1; b <= 1; b += 1) {
          const jb = ((j + b + n1) % n1) * strides[1];
          for (let c = -1; c <= 1; c += 1) {
            if (labels[ia + jb + ((k + c + n2) % n2)] === label) own += weight[a + 1] * weight[b + 1] * weight[c + 1];
          }
        }
      }
    }
    field[4 * at + 2] = Math.round((255 * own) / 64);
    field[4 * at + 3] = 255;
    if ((at & (every - 1)) === every - 1) yield;
  }
  return field;
}

/** Threads a workgroup runs; one thread a grid point. */
const WORKGROUP = 64;
/** Workgroups in a row of a dispatch, under every device's 65,535 limit. */
const ROW = 32768;

const SHADER = /* wgsl */ `
struct Grid { n0: u32, n1: u32, n2: u32, size: u32, axis: u32, labelled: f32, pad0: u32, pad1: u32 }
@group(0) @binding(0) var<uniform> grid: Grid;
@group(0) @binding(1) var<storage, read> labels: array<u32>;
@group(0) @binding(2) var<storage, read> source: array<f32>;
@group(0) @binding(3) var<storage, read_write> dest: array<f32>;
@group(0) @binding(4) var<storage, read_write> packed: array<u32>;
@group(0) @binding(5) var<storage, read> small: array<u32>;
@group(0) @binding(6) var<storage, read_write> drawn: array<u32>;

// A labelled cell with fewer than SPIKE_NEIGHBOURS of its 26 neighbours in its own region is cut, unless its region is
// small (\`small\`): the same rule as \`withoutSpikes\` on the page.
@compute @workgroup_size(${WORKGROUP})
fn despike(@builtin(global_invocation_id) id: vec3u) {
  let at = index(id);
  if (at >= grid.size) { return; }
  let label = labels[at];
  if (label == 0u || small[label] != 0u) { drawn[at] = label; return; }
  let i = at / (grid.n1 * grid.n2);
  let j = (at / grid.n2) % grid.n1;
  let k = at % grid.n2;
  var same = 0u;
  for (var a = 0u; a < 3u; a++) {
    let ia = ((i + a + grid.n0 - 1u) % grid.n0) * grid.n1;
    for (var b = 0u; b < 3u; b++) {
      let jb = (ia + (j + b + grid.n1 - 1u) % grid.n1) * grid.n2;
      for (var c = 0u; c < 3u; c++) {
        if ((a != 1u || b != 1u || c != 1u) && labels[jb + (k + c + grid.n2 - 1u) % grid.n2] == label) { same++; }
      }
    }
  }
  drawn[at] = select(0u, label, same >= ${SPIKE_NEIGHBOURS}u);
}

fn index(id: vec3u) -> u32 { return id.x + id.y * ${WORKGROUP * ROW}u; }

@compute @workgroup_size(${WORKGROUP})
fn seed(@builtin(global_invocation_id) id: vec3u) {
  let at = index(id);
  if (at >= grid.size) { return; }
  dest[at] = select(0.0, 1.0, labels[at] != 0u);
}

// One pass of [1, 2, 1] / 4 along \`grid.axis\`, wrapping as the cell does.
@compute @workgroup_size(${WORKGROUP})
fn blur(@builtin(global_invocation_id) id: vec3u) {
  let at = index(id);
  if (at >= grid.size) { return; }
  let strides = array<u32, 3>(grid.n1 * grid.n2, grid.n2, 1u);
  let counts = array<u32, 3>(grid.n0, grid.n1, grid.n2);
  let stride = strides[grid.axis];
  let count = counts[grid.axis];
  let place = (at / stride) % count;
  let below = select(at - stride, at + (count - 1u) * stride, place == 0u);
  let above = select(at + stride, at - (count - 1u) * stride, place == count - 1u);
  dest[at] = 0.25 * source[below] + 0.5 * source[at] + 0.25 * source[above];
}

@compute @workgroup_size(${WORKGROUP})
fn pack(@builtin(global_invocation_id) id: vec3u) {
  let at = index(id);
  if (at >= grid.size) { return; }
  let strides = array<u32, 3>(grid.n1 * grid.n2, grid.n2, 1u);
  let counts = array<u32, 3>(grid.n0, grid.n1, grid.n2);
  let own = labels[at];
  var label = own;
  for (var axis = 0u; axis < 3u && label == 0u; axis++) {
    let place = (at / strides[axis]) % counts[axis];
    label = labels[select(at - strides[axis], at + (counts[axis]-1u)*strides[axis], place == 0u)];
    if (label == 0u) { label = labels[select(at + strides[axis], at-(counts[axis]-1u)*strides[axis], place == counts[axis]-1u)]; }
  }
  let inside = select(0.0, max(source[at], select(0.0, grid.labelled, small[own] != 0u)), label != 0u);
  var share = 0u;
  if (label != 0u) {
    let i = at / strides[0];
    let j = (at / strides[1]) % grid.n1;
    let k = at % grid.n2;
    for (var a = 0u; a < 3u; a++) {
      let ia = ((i + a + grid.n0 - 1u) % grid.n0) * strides[0];
      for (var b = 0u; b < 3u; b++) {
        let jb = ((j + b + grid.n1 - 1u) % grid.n1) * strides[1];
        for (var c = 0u; c < 3u; c++) {
          if (labels[ia + jb + (k + c + grid.n2 - 1u) % grid.n2] == label) {
            share += (1u + u32(a == 1u)) * (1u + u32(b == 1u)) * (1u + u32(c == 1u));
          }
        }
      }
    }
  }
  let r = u32(floor(255.0 * inside + 0.5));
  let blue = (255u * share + 32u) / 64u;
  packed[at] = r | ((label & 255u) << 8u) | (blue << 16u) | (255u << 24u);
}
`;

interface Compute {
  device: GPUDevice;
  layout: GPUBindGroupLayout;
  seed: GPUComputePipeline;
  blur: GPUComputePipeline;
  pack: GPUComputePipeline;
  despike: GPUComputePipeline;
}

let compute: Promise<Compute | null> | null = null;

/** The page's compute device for fields, made once; null where the browser has no WebGPU or refuses it. */
function computeDevice(): Promise<Compute | null> {
  if (compute) return compute;
  compute = (async () => {
    const gpu = browserGpu();
    if (!gpu) return null;
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    device.lost.then(() => { compute = null; });
    const module = device.createShaderModule({ code: SHADER });
    const storage = (binding: number, type: GPUBufferBindingType): GPUBindGroupLayoutEntry => ({
      binding, visibility: GPUShaderStage.COMPUTE, buffer: { type },
    });
    const layout = device.createBindGroupLayout({
      entries: [storage(0, "uniform"), storage(1, "read-only-storage"), storage(2, "read-only-storage"),
        storage(3, "storage"), storage(4, "storage"), storage(5, "read-only-storage"), storage(6, "storage")],
    });
    const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
    const pipeline = (entryPoint: string) => device.createComputePipeline({ layout: pipelineLayout, compute: { module, entryPoint } });
    return { device, layout, seed: pipeline("seed"), blur: pipeline("blur"), pack: pipeline("pack"), despike: pipeline("despike") };
  })().catch(() => null);
  return compute;
}

/** `grid`'s field made by the compute passes and read back; null where there is no device or the grid is too large. */
export async function gpuField(grid: RegionGridDocument): Promise<Uint8Array | null> {
  const gpu = await computeDevice();
  if (!gpu) return null;
  const { device, layout } = gpu;
  const { labels, shape } = await coarseLabels(grid);
  const [n0, n1, n2] = shape;
  const size = n0 * n1 * n2;
  if (4 * size > device.limits.maxStorageBufferBindingSize) return null;
  const wide = Uint32Array.from(labels);
  const smallFlags = smallRegions(labels);
  const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
  const labelBuffer = device.createBuffer({ size: wide.byteLength, usage });
  device.queue.writeBuffer(labelBuffer, 0, wide);
  const ping = device.createBuffer({ size: 4 * size, usage });
  const pong = device.createBuffer({ size: 4 * size, usage });
  const out = device.createBuffer({ size: 4 * size, usage });
  const read = device.createBuffer({ size: 4 * size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const smallBuffer = device.createBuffer({ size: smallFlags.byteLength, usage });
  device.queue.writeBuffer(smallBuffer, 0, smallFlags);
  const drawn = device.createBuffer({ size: wide.byteLength, usage });
  const uniforms: GPUBuffer[] = [];
  const groups = Math.ceil(size / WORKGROUP);
  const dispatch = [Math.min(groups, ROW), Math.ceil(groups / ROW)] as const;
  const encoder = device.createCommandEncoder();
  const pass = (pipeline: GPUComputePipeline, axis: number, source: GPUBuffer, target: GPUBuffer) => {
    const uniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const values = new ArrayBuffer(32);
    new Uint32Array(values).set([n0, n1, n2, size, axis]);
    new Float32Array(values, 20, 1)[0] = LABELLED;
    device.queue.writeBuffer(uniform, 0, values);
    uniforms.push(uniform);
    const group = device.createBindGroup({
      layout,
      entries: [uniform, labelBuffer, source, target, out, smallBuffer, drawn].map((buffer, binding) => ({ binding, resource: { buffer } })),
    });
    const compute = encoder.beginComputePass();
    compute.setPipeline(pipeline);
    compute.setBindGroup(0, group);
    compute.dispatchWorkgroups(dispatch[0], dispatch[1]);
    compute.end();
  };
  pass(gpu.despike, 0, pong, ping);
  encoder.copyBufferToBuffer(drawn, 0, labelBuffer, 0, wide.byteLength);
  pass(gpu.seed, 0, pong, ping);
  let source = ping;
  let target = pong;
  for (let axis = 0; axis < 6; axis += 1) {
    pass(gpu.blur, axis % 3, source, target);
    [source, target] = [target, source];
  }
  pass(gpu.pack, 0, source, target);
  encoder.copyBufferToBuffer(out, 0, read, 0, 4 * size);
  device.queue.submit([encoder.finish()]);
  try {
    await read.mapAsync(GPUMapMode.READ);
    return new Uint8Array(read.getMappedRange().slice(0));
  } finally {
    read.unmap();
    for (const buffer of [labelBuffer, ping, pong, out, read, smallBuffer, drawn, ...uniforms]) buffer.destroy();
  }
}
