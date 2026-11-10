import { densityRect, type DensityRect } from "./density-rect";
import { densityDepth } from "./shader-density-depth";
import { densityState, sameDensityState } from "./density-state";
import { densityDetail } from "./density-detail";
import { Matrix3, Matrix4 } from "three";
import type { DensityDrawing } from "../gl/density-adapter";
import { channels } from "../../lib/color";
import { densityBounds, levelRank, windowSpan } from "../volume";
import { SurfaceEngine, type ResidentField, type SurfaceProgram, type SurfaceTarget } from "./surface-engine";
import { DENSITY_PRODUCER, DENSITY_COMPOSITE } from "./shader-density";
import { LAYER_FIELD_PRODUCER } from "./shader-layer-field";
import { SAMPLES, drawnSize, type DrawerContext, type FrameView, type Item } from "./drawer-context";

interface Draw { uniform: GPUBuffer; producer: GPUBindGroup; key: object; offset: number; target?: SurfaceTarget; strength: number; program?: SurfaceProgram }
const blend: GPUBlendState = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } };

/** Density adapter: raw scalar residency, all-crossing weighted OIT and camera-facing hit outlines. */
export class DensitySurfaces {
  private readonly engine: SurfaceEngine;
  private readonly producerLayout: GPUBindGroupLayout;
  private readonly consumerLayout: GPUBindGroupLayout;
  private readonly program: SurfaceProgram;
  private layerProgram?: SurfaceProgram;
  private readonly contourProgram: SurfaceProgram;
  private readonly composite: GPURenderPipeline;
  private readonly outlines = new Map<string, GPURenderPipeline>();
  private readonly composites = new Map<GPUTextureFormat, GPURenderPipeline>();
  private readonly consumerModule: GPUShaderModule;
  private readonly depthPipeline: GPURenderPipeline;
  private readonly depthLayout: GPUBindGroupLayout;
  private readonly cropUniform: GPUBuffer;
  private rect: DensityRect = [0, 0, 1, 1];
  private readonly draws: Draw[] = [];
  private active: Draw[] = [];
  private width = 1;
  private height = 1;
  private mode = "surface";
  private opaque!: SurfaceTarget;
  private sums!: SurfaceTarget;
  private readonly opaqueKey = {};
  private state: unknown[] | null = null;
  private reuse = false;
  private readonly sumsKey = {};

  constructor(private readonly ctx: DrawerContext) {
    const d = ctx.device as GPUDevice;
    this.engine = new SurfaceEngine(d);
    const common: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: 3, buffer: {} }, { binding: 1, visibility: 3, buffer: { hasDynamicOffset: true } },
      { binding: 2, visibility: 2, buffer: {} },
    ];
    this.producerLayout = d.createBindGroupLayout({ entries: [...common,
      { binding: 3, visibility: 2, texture: { viewDimension: "3d", sampleType: "unfilterable-float" } },
      { binding: 4, visibility: 2, texture: { sampleType: "unfilterable-float" } },
      ...[5, 6].map(binding => ({ binding, visibility: 2, texture: { viewDimension: "3d" as const, sampleType: "unfilterable-float" as const } })),
    ] });
    this.consumerLayout = d.createBindGroupLayout({ entries: [...common,
      ...[3, 4, 5].map(binding => ({ binding, visibility: 2, texture: { sampleType: "unfilterable-float" as const } })),
    ] });
    this.program = { code: DENSITY_PRODUCER, layout: this.producerLayout, labels: false };
    this.contourProgram = { ...this.program, constants: { FIRST_HIT: 1 } };
    const module = d.createShaderModule({ code: DENSITY_COMPOSITE });
    this.consumerModule = module;
    const pipeline = (entryPoint: string) => d.createRenderPipeline({
      layout: d.createPipelineLayout({ bindGroupLayouts: [this.consumerLayout] }),
      vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint, targets: [{ format: ctx.format, blend }] },
      multisample: { count: SAMPLES },
    });
    this.composite = pipeline("composite");
    this.cropUniform = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.depthLayout = d.createBindGroupLayout({ entries: [
      { binding: 0, visibility: 2, texture: { sampleType: "depth", multisampled: SAMPLES > 1 } },
      { binding: 1, visibility: 2, buffer: {} },
    ] });
    const depthModule = d.createShaderModule({ code: densityDepth(SAMPLES) });
    this.depthPipeline = d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [this.depthLayout] }),
      vertex: { module: depthModule, entryPoint: "vertex" }, fragment: { module: depthModule, entryPoint: "copy", targets: [{ format: "r32float" }] } });
  }

  prepare(items: readonly Item[], view: FrameView): void {
    const state = densityState(this.ctx, items, view);
    this.reuse = sameDensityState(this.state, state); this.state = state;
    if (this.reuse) return;
    const entries = items.filter(item => item.kind === "density").map(item => ({ item, detail: densityDetail(item, view) }));
    [this.width, this.height] = drawnSize(view);
    this.rect = densityRect(items, view);
    const cropWidth = Math.max(1, this.rect[2]), cropHeight = Math.max(1, this.rect[3]);
    this.ctx.device.queue.writeBuffer(this.cropUniform, 0, new Float32Array(this.rect));
    const fields = new Set<object>(), layers = new Set<object>([this.opaqueKey, this.sumsKey]);
    this.opaque = this.engine.target(this.opaqueKey, cropWidth, cropHeight, ["r32float"], "density opaque depth");
    this.sums = this.engine.target(this.sumsKey, cropWidth, cropHeight, ["rgba16float", "rgba16float"], "density accumulation");
    this.active = [];
    for (const { item, detail } of entries) {
      const { place, style, mode, generic } = item.material.userData.density as DensityDrawing;
      this.mode = mode;
      const record = place.record, shape = detail.selected.shape;
      let field!: ResidentField, voxels!: ResidentField, bricks!: ResidentField;
      for (const level of detail.pyramid) {
        for (const source of level.sources) fields.add(source.key);
        const f = this.engine.field(level.sources[0]), v = this.engine.field(level.sources[1]), b = this.engine.field(level.sources[2]);
        if (level === detail.selected) { field = f; voxels = v; bricks = b; }
      }
      const fractions = record.surfaces!.map(s => s.fraction);
      const extra: GPUBindGroupEntry[] = [];
      if (generic) for (const [binding, source] of [[7, generic.labels], [8, generic.palette], [9, generic.secondary], [10, generic.labelsTo], [11, generic.paletteTo]] as const) {
        fields.add(source.key); extra.push({ binding, resource: this.engine.field(source).view });
      }
      for (const cell of place.cells.filter(cell => cell.opacity > 0)) for (let level = 0; level < fractions.length; level++) {
        const index = this.active.length;
        let draw = this.draws[index];
        if (!draw) {
          draw = { uniform: this.ctx.device.createBuffer({ size: 512, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
            key: {}, offset: 0 } as Draw;
          this.draws.push(draw);
        }
        draw.offset = items.indexOf(item) * 256; draw.strength = cell.opacity;
        draw.program = generic ? this.forLayers() : this.program;
        const data = new Float32Array(128);
        const inverse = new Matrix4().copy(item.modelView).invert();
        const frac = new Matrix4().setFromMatrix3(new Matrix3().set(...place.lattice.inverse.flat() as [number,number,number,number,number,number,number,number,number]).transpose());
        data.set(inverse.elements); data.set(frac.elements, 16);
        data.set(new Matrix4().multiplyMatrices(frac, inverse).transpose().elements, 32);
        data.set(shape, 48); data[51] = generic?.level ?? record.surfaces![level].value;
        data[75] = generic?.mix ?? 0;
        data.set(detail.selected.origin, 52); data[55] = levelRank(level, fractions);
        const span = detail.selected.spans?.[level] ?? densityBounds(record, place.lattice.inverse)[level];
        const [low, high] = windowSpan(...span, place.origin);
        data.set(low, 56); data.set(high, 72); data[59] = style.opacity * cell.opacity;
        const plane = place.plane;
        if (plane) {
          data.set(plane.normal, 60);
          data[63] = plane.normal.reduce((sum, n, a) => sum + n * (plane.point[a] - cell.offset[a]), 0);
          data[67] = 1;
        }
        data.set((channels(style.color) ?? [194, 37, 92]).map(c => c / 255), 64);
        // inverseView's origin is local to this repeated cell; group.modelView still describes the subject.
        inverse.elements[12] -= cell.offset[0]; inverse.elements[13] -= cell.offset[1]; inverse.elements[14] -= cell.offset[2];
        data.set(inverse.elements); data.set(cell.offset, 68); data[71] = cell.opacity; data.set(this.rect, 76);
        this.ctx.device.queue.writeBuffer(draw.uniform, 0, data);
        draw.producer = this.engine.bind(draw.key, draw.program.layout, [
          ...this.common(draw), { binding: 3, resource: field.view }, { binding: 4, resource: this.opaque.views[0] },
          { binding: 5, resource: voxels.view }, { binding: 6, resource: bricks.view },
          ...extra,
        ]);
        if (mode === "contours") {
          layers.add(draw); draw.target = this.engine.layer(draw, cropWidth, cropHeight, false);
        }
        this.active.push(draw);
      }
    }
    while (this.draws.length > this.active.length) this.draws.pop()!.uniform.destroy();
    this.engine.retain(fields, layers);
    this.ctx.uploaded += this.engine.uploaded; this.engine.uploaded = 0;
  }

  private common(draw: Draw): GPUBindGroupEntry[] {
    return [{ binding: 0, resource: { buffer: this.ctx.frameBuffer } },
      { binding: 1, resource: { buffer: this.ctx.groupBuffer, size: 256 } }, { binding: 2, resource: { buffer: draw.uniform } }];
  }

  private forLayers(): SurfaceProgram {
    if (!this.layerProgram) {
      const base = [0, 1, 2].map(binding => ({ binding, visibility: binding === 2 ? 2 : 3,
        buffer: binding === 1 ? { hasDynamicOffset: true } : {} }));
      const entries: GPUBindGroupLayoutEntry[] = [...base,
        ...[3, 5, 6, 9].map(binding => ({ binding, visibility: 2, texture: { viewDimension: "3d" as const, sampleType: "unfilterable-float" as const } })),
        ...[4, 8, 11].map(binding => ({ binding, visibility: 2, texture: { sampleType: "unfilterable-float" as const } })),
        ...[7, 10].map(binding => ({ binding, visibility: 2, texture: { viewDimension: "3d" as const, sampleType: "uint" as const } })),
      ];
      this.layerProgram = { code: LAYER_FIELD_PRODUCER, layout: this.ctx.device.createBindGroupLayout({ entries }), labels: false };
    }
    return this.layerProgram;
  }

  /** Snapshot before any translucent depth masks. No second structure draw and no density work when hidden. */
  snapshot(encoder: GPUCommandEncoder, depth: GPUTexture): void {
    if (this.reuse) return;
    const pass = encoder.beginRenderPass({ colorAttachments: this.opaque.attachments, timestampWrites: this.ctx.stampsFor("density-depth") });
    pass.setViewport(0, 0, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]), 0, 1);
    pass.setScissorRect(0, 0, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]));
    pass.setPipeline(this.depthPipeline);
    pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: this.depthLayout,
      entries: [{ binding: 0, resource: depth.createView({ aspect: "depth-only" }) }, { binding: 1, resource: { buffer: this.cropUniform } }] }));
    pass.draw(3); pass.end();
  }

  surface(encoder: GPUCommandEncoder): void {
    if (!this.isContour) return;
    if (!this.reuse) this.active.forEach((draw, index) => {
      const interval = this.ctx.stampsFor("density-surface");
      const stamps = interval && (index === 0 || index === this.active.length - 1) ? { querySet: interval.querySet,
        ...(index === 0 ? { beginningOfPassWriteIndex: interval.beginningOfPassWriteIndex } : {}),
        ...(index === this.active.length - 1 ? { endOfPassWriteIndex: interval.endOfPassWriteIndex } : {}) } : undefined;
      this.engine.build(encoder, this.contourProgram, draw.target!, draw.producer, draw.offset, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]), stamps);

    });
  }

  contours(pass: GPURenderPassEncoder, depthFormat: GPUTextureFormat): void {
    if (!this.isContour || this.rect[2] <= 0 || this.rect[3] <= 0) return;
    const x = Math.max(0, this.rect[0]), y = Math.max(0, this.rect[1]);
    const width = Math.min(this.width, this.rect[0] + this.rect[2]) - x, height = Math.min(this.height, this.rect[1] + this.rect[3]) - y;
    if (width <= 0 || height <= 0) return;
    pass.setScissorRect(x, y, width, height);
    for (const draw of this.active) {
      const key = depthFormat + "/" + (draw.strength >= 1);
      let pipeline = this.outlines.get(key);
      if (!pipeline) {
        const module = this.consumerModule;
        pipeline = this.ctx.device.createRenderPipeline({
          layout: this.ctx.device.createPipelineLayout({ bindGroupLayouts: [this.consumerLayout] }),
          vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "outline", targets: [{ format: this.ctx.format, blend }] },
          multisample: { count: SAMPLES }, depthStencil: { format: depthFormat, depthCompare: "less-equal", depthWriteEnabled: draw.strength >= 1 },
        });
        this.outlines.set(key, pipeline!);
      }
      pass.setPipeline(pipeline!);
      pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: this.consumerLayout, entries: [...this.common(draw),
        { binding: 3, resource: draw.target!.views[0] }, { binding: 4, resource: draw.target!.views[1] }, { binding: 5, resource: this.opaque.views[0] }] }), [draw.offset]);
      pass.draw(3);
    }
  }

  finish(encoder: GPUCommandEncoder, colour: GPUTexture, resolve: GPUTextureView): void {
    if (this.isContour) return;
    if (!this.reuse) this.active.forEach((draw, index) => {
      const interval = this.ctx.stampsFor("density-surface");
      const stamps = interval && (index === 0 || index === this.active.length - 1) ? { querySet: interval.querySet,
        ...(index === 0 ? { beginningOfPassWriteIndex: interval.beginningOfPassWriteIndex } : {}),
        ...(index === this.active.length - 1 ? { endOfPassWriteIndex: interval.endOfPassWriteIndex } : {}) } : undefined;
      this.engine.accumulate(encoder, draw.program ?? this.program, this.sums, draw.producer, draw.offset, Math.max(1, this.rect[2]), Math.max(1, this.rect[3]), index === 0, stamps);
    });
    const pass = encoder.beginRenderPass({ label: "density overlay", timestampWrites: this.ctx.stampsFor("density-overlay"), colorAttachments: [SAMPLES === 1
      ? { view: resolve, loadOp: "load", storeOp: "store" }
      : { view: colour.createView(), resolveTarget: resolve, loadOp: "load", storeOp: "discard" }] });
    this.compositeInto(pass);
    pass.end();
  }

  /** A retained overlay can share the scene's final MSAA resolve without another colour store/load. */
  compositeInto(pass: GPURenderPassEncoder, depth?: GPUTextureFormat): void {
    pass.setViewport(0, 0, this.width, this.height, 0, 1); pass.setScissorRect(...this.rect);
    let pipeline = depth ? this.composites.get(depth) : this.composite;
    if (!pipeline && depth) {
      const module = this.consumerModule;
      pipeline = this.ctx.device.createRenderPipeline({
        layout: this.ctx.device.createPipelineLayout({ bindGroupLayouts: [this.consumerLayout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "composite", targets: [{ format: this.ctx.format, blend }] },
        multisample: { count: SAMPLES }, depthStencil: { format: depth, depthCompare: "always", depthWriteEnabled: false },
      });
      this.composites.set(depth, pipeline!);
    }
    pass.setPipeline(pipeline!);
    for (const draw of this.rect[2] > 0 && this.rect[3] > 0 ? this.active.slice(0, 1) : []) {
      const target = this.sums;
      pass.setBindGroup(0, this.ctx.device.createBindGroup({ layout: this.consumerLayout, entries: [...this.common(draw),
        { binding: 3, resource: target.views[0] }, { binding: 4, resource: target.views[1] }, { binding: 5, resource: this.opaque.views[0] }] }), [draw.offset]);
      pass.draw(3);
    }
  }

  get isContour(): boolean { return this.mode === "contours"; }
  get reusesSurface(): boolean { return this.reuse && !this.isContour; }
  get needsSnapshot(): boolean { return !this.reuse && !this.isContour; }
  get buildsSurface(): boolean { return !this.reuse && this.active.length > 0; }

  held(): Record<string, number> { return { ...this.engine.held(), "density uniforms": this.draws.length * 512 + 16 }; }
  dispose(): void { this.engine.dispose(); this.cropUniform.destroy(); this.draws.forEach(d => d.uniform.destroy()); }
}
