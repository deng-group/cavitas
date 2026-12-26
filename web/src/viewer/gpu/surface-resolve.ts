import type { SurfaceTarget } from "./surface-engine";

/** A marched program as the resolve passes take it: its producer code with RESOLVE_COMPUTE and with RESOLVE_FILL appended, and its override constants. */
export interface ResolveProgram {
  readonly computeCode: string;
  readonly fillCode: string;
  readonly constants?: Record<string, GPUPipelineConstantValue>;
}

/** One halved layer's draw: the producer's bindings and uniform offset, the layer's extent in its own pixels, and the two resolve bindings `bind` made. */
export interface ResolveDraw {
  readonly producer: GPUBindGroup;
  readonly offset: number;
  readonly width: number;
  readonly height: number;
  readonly marching: GPUBindGroup;
  readonly resolve: GPUBindGroup;
}

interface Buffers {
  pixels: number;
  capacity: number;
  index: GPUBuffer;
  blocks: GPUBuffer;
  refined: GPUBuffer;
  control: GPUBuffer;
  args: GPUBuffer;
  tiles: GPUBuffer;
  argsBind: GPUBindGroup;
}

const blend: GPUBlendState = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } };

/**
 * The shared screen resolve of a marched surface (surface-resolve-wgsl.ts): the march list's storage, sized to what the card reports a frame listed; the classify, size and block-march passes; the fill that blends the layer and reads the marched blocks; and the switch to the full-resolution layer for sixty frames after a frame listed more than three quarters of its blocks, where cells a few pixels across put an edge in nearly every block.
 */
export class SurfaceResolve {
  readonly marchingLayout: GPUBindGroupLayout;
  readonly readLayout: GPUBindGroupLayout;
  private readonly argsLayout: GPUBindGroupLayout;
  private readonly placeholder: GPUBuffer;
  private readonly computePipelines = new Map<string, { classify: GPUComputePipeline; size: GPUComputePipeline; march: GPUComputePipeline }>();
  private readonly fillPipelines = new Map<string, GPURenderPipeline>();
  private buffers: Buffers | null = null;
  private needed = 0;
  /** The pixels of the layer whose count `needed` came from, to scale it to a layer of another size. */
  private neededPixels = 0;
  /** The blocks the last frame read back listed. */
  private listed = 0;
  private count: GPUBuffer | null = null;
  private counting = false;
  private fullFrames = 0;

  /**
   * `redraw` asks for another frame: one whose blocks overflowed the march list left them unmarched, and the frame
   * after it, the list sized from that count, is the complete one.
   */
  constructor(private readonly device: GPUDevice, private readonly producerLayout: GPUBindGroupLayout, private readonly redraw: () => void = () => undefined) {
    this.marchingLayout = device.createBindGroupLayout({ label: "surface resolve marching", entries: [
      { binding: 1, visibility: 4, texture: { sampleType: "unfilterable-float" } },
      { binding: 2, visibility: 4, texture: { sampleType: "uint" } },
      ...[3, 4, 5, 6, 7].map(binding => ({ binding, visibility: 4, buffer: { type: "storage" as const } })),
    ] });
    this.readLayout = device.createBindGroupLayout({ label: "surface resolve fill", entries: [
      { binding: 0, visibility: 2, texture: {} },
      { binding: 1, visibility: 2, texture: { sampleType: "unfilterable-float" } },
      ...[3, 5].map(binding => ({ binding, visibility: 2, buffer: { type: "read-only-storage" as const } })),
    ] });
    this.argsLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 4, buffer: { type: "storage" } }] });
    this.placeholder = device.createBuffer({ label: "surface march placeholder", size: 16, usage: GPUBufferUsage.STORAGE });
  }

  /** Whether the next frame's layer is halved, given the blocks a halved layer of the surface's own rectangle holds: after a frame that listed more than three quarters of them (up to there the halved layer costs no more than the full one and holds less), the next sixty frames are drawn at full resolution, counted in frames so the same frames draw the same way. */
  halves(blocks: number): boolean {
    if (this.listed > 0.75 * blocks && this.fullFrames === 0) { this.fullFrames = 60; this.listed = 0; }
    if (this.fullFrames > 0) { this.fullFrames -= 1; return false; }
    return true;
  }

  /** The two resolve bindings of a halved layer (colour, distance, keys), made through `bind` so they survive while their resources do. */
  bindings(target: SurfaceTarget, keys: GPUTextureView, bind: (layout: GPUBindGroupLayout, entries: GPUBindGroupEntry[], which: "marching" | "resolve") => GPUBindGroup) {
    const m = this.buffersFor(target);
    return {
      marching: bind(this.marchingLayout, [
        { binding: 1, resource: target.views[1] }, { binding: 2, resource: target.views[2] ?? keys },
        { binding: 3, resource: { buffer: m.index } }, { binding: 4, resource: { buffer: m.blocks } },
        { binding: 5, resource: { buffer: m.refined } }, { binding: 6, resource: { buffer: m.control } },
        { binding: 7, resource: { buffer: m.tiles } },
      ], "marching"),
      resolve: bind(this.readLayout, [
        { binding: 0, resource: target.views[0] }, { binding: 1, resource: target.views[1] },
        { binding: 3, resource: { buffer: m.index } }, { binding: 5, resource: { buffer: m.refined } },
      ], "resolve"),
    };
  }

  /** What the outline passes read of the marched blocks: the block index, the marched pixels and the busy tiles; placeholders when nothing is halved. */
  reads(on: boolean): { index: GPUBuffer; refined: GPUBuffer; tiles: GPUBuffer } {
    const m = on ? this.buffers : null;
    return { index: m?.index ?? this.placeholder, refined: m?.refined ?? this.placeholder, tiles: m?.tiles ?? this.placeholder };
  }

  /** Classify, size and march one halved layer, then read back how many blocks it listed, without waiting for it. */
  encode(encoder: GPUCommandEncoder, program: ResolveProgram, draw: ResolveDraw, stamps?: { querySet: GPUQuerySet; beginningOfPassWriteIndex: number; endOfPassWriteIndex: number }): void {
    const m = this.buffers;
    if (!m) return;
    const pipelines = this.computeFor(program);
    encoder.clearBuffer(m.control); encoder.clearBuffer(m.tiles);
    let pass = encoder.beginComputePass({ label: "surface march classify", timestampWrites: stamps ? { querySet: stamps.querySet, beginningOfPassWriteIndex: stamps.beginningOfPassWriteIndex } : undefined });
    pass.setPipeline(pipelines.classify); pass.setBindGroup(0, draw.producer, [draw.offset]); pass.setBindGroup(1, draw.marching);
    pass.dispatchWorkgroups(Math.ceil(draw.width / 8), Math.ceil(draw.height / 8));
    pass.setPipeline(pipelines.size); pass.setBindGroup(2, m.argsBind); pass.dispatchWorkgroups(1); pass.end();
    pass = encoder.beginComputePass({ label: "surface march blocks", timestampWrites: stamps ? { querySet: stamps.querySet, endOfPassWriteIndex: stamps.endOfPassWriteIndex } : undefined });
    pass.setPipeline(pipelines.march); pass.setBindGroup(0, draw.producer, [draw.offset]); pass.setBindGroup(1, draw.marching);
    pass.dispatchWorkgroupsIndirect(m.args, 0); pass.end();
    if (this.counting) return;
    const count = this.count ??= this.device.createBuffer({ label: "surface march count read", size: 4, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    encoder.copyBufferToBuffer(m.control, 0, count, 0, 4);
    this.counting = true;
    // Mapped only once this frame's work is submitted, which the drawer does before it returns.
    const capacity = m.capacity, pixels = m.pixels;
    queueMicrotask(() => count.mapAsync(GPUMapMode.READ).then(() => {
      this.listed = new Uint32Array(count.getMappedRange())[0];
      this.needed = Math.ceil(this.listed * 1.25);
      this.neededPixels = pixels;
      count.unmap(); this.counting = false;
      if (this.listed > capacity) this.redraw();
    }).catch(() => { this.counting = false; }));
  }

  /** The fill of a halved layer into the scene pass: the producer's program with its resolve entry. */
  fillPipeline(program: ResolveProgram, format: GPUTextureFormat, depthFormat: GPUTextureFormat, samples: number): GPURenderPipeline {
    const key = JSON.stringify(program.constants) + program.fillCode.length + format + depthFormat + samples;
    const known = this.fillPipelines.get(key);
    if (known) return known;
    const module = this.device.createShaderModule({ label: "surface resolve", code: program.fillCode });
    const pipeline = this.device.createRenderPipeline({ label: "surface resolve",
      layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.producerLayout, this.readLayout] }),
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: "resolve", constants: program.constants, targets: [{ format, blend }] },
      primitive: { topology: "triangle-list" }, multisample: { count: samples },
      depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: "less-equal" },
    });
    this.fillPipelines.set(key, pipeline);
    return pipeline;
  }

  held(): number {
    const m = this.buffers;
    return m ? m.index.size + m.blocks.size + m.refined.size + m.control.size + m.args.size + m.tiles.size : 0;
  }

  /** The march's buffers given back; what the card last listed is kept, so the next frame's are as large. */
  rest(): void {
    this.drop();
  }

  dispose(): void {
    this.drop(); this.placeholder.destroy(); this.count?.destroy();
  }

  /**
   * Storage sized to the layer's capacity: at first a thirty-second of its pixels may be listed, then what the card last
   * reported, and a quarter more, scaled by area to a layer of another size (a frame the governor drew smaller, then a
   * whole one).
   */
  private buffersFor(target: SurfaceTarget): Buffers {
    const pixels = target.width * target.height;
    const scaled = this.neededPixels > 0 ? Math.ceil(this.needed * pixels / this.neededPixels) : this.needed;
    const wanted = Math.min(pixels, Math.max(Math.ceil(pixels / 32), scaled));
    if (this.buffers?.pixels === pixels && this.buffers.capacity >= wanted) return this.buffers;
    this.drop();
    const buffer = (label: string, size: number, usage = 0) => this.device.createBuffer({ label, size, usage: GPUBufferUsage.STORAGE | usage });
    const args = buffer("surface march dispatch", 16, GPUBufferUsage.INDIRECT);
    this.buffers = { pixels, capacity: wanted, index: buffer("surface march index", pixels * 4), blocks: buffer("surface march blocks", wanted * 4),
      refined: buffer("surface marched pixels", wanted * 4 * 2 * 4), control: buffer("surface march count", 16, GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC), args,
      tiles: buffer("surface march tiles", Math.ceil(target.width / 4) * Math.ceil(target.height / 4) * 4, GPUBufferUsage.COPY_DST),
      argsBind: this.device.createBindGroup({ layout: this.argsLayout, entries: [{ binding: 0, resource: { buffer: args, size: 12 } }] }) };
    return this.buffers;
  }

  private drop(): void {
    const m = this.buffers;
    if (!m) return;
    for (const buffer of [m.index, m.blocks, m.refined, m.control, m.args, m.tiles]) buffer.destroy();
    this.buffers = null;
  }

  private computeFor(program: ResolveProgram) {
    const key = JSON.stringify(program.constants) + program.computeCode.length;
    const known = this.computePipelines.get(key);
    if (known) return known;
    const module = this.device.createShaderModule({ label: "surface march", code: program.computeCode });
    const compute = (entryPoint: string, layouts: GPUBindGroupLayout[]) => this.device.createComputePipeline({ label: "surface " + entryPoint,
      layout: this.device.createPipelineLayout({ bindGroupLayouts: layouts }), compute: { module, entryPoint, constants: program.constants } });
    const made = { classify: compute("classify", [this.producerLayout, this.marchingLayout]),
      size: compute("marchSize", [this.producerLayout, this.marchingLayout, this.argsLayout]),
      march: compute("march", [this.producerLayout, this.marchingLayout]) };
    this.computePipelines.set(key, made);
    return made;
  }
}
