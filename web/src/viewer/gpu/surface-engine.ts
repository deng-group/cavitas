import { surfaceBricks } from "./surface-bricks";

/** Borrowed bytes are immutable for a volume; mutable 2-D lookup tables use version. Texture axes are x,y,z. */
export interface SurfaceField {
  key: object;
  data: Uint8Array<ArrayBuffer> | Float32Array<ArrayBuffer>;
  format?: "rgba8unorm" | "r32float";
  size: readonly [number, number, number];
  volume: boolean;
  extrema: "scalar" | "curve" | "none";
  version: number;
  name: string;
}
export interface ResidentField {
  view: GPUTextureView;
  high: GPUTextureView;
  low: GPUTextureView;
}
export interface SurfaceTarget {
  readonly width: number;
  readonly height: number;
  readonly views: readonly GPUTextureView[];
  readonly attachments: GPURenderPassColorAttachment[];
  readonly depth?: GPURenderPassDepthStencilAttachment;
}
interface FieldHeld extends ResidentField {
  source: SurfaceField;
  textures: GPUTexture[];
  bytes: number;
  brickBytes: number;
}
interface TargetHeld extends SurfaceTarget {
  textures: GPUTexture[];
  formats: readonly GPUTextureFormat[];
  bytes: number;
  name: string;
}
export interface SurfaceProgram {
  readonly code: string;
  readonly layout: GPUBindGroupLayout;
  readonly labels: boolean;
  readonly constants?: Record<string, GPUPipelineConstantValue>;
}
type Binding = { layout: GPUBindGroupLayout; entries: GPUBindGroupEntry[]; group: GPUBindGroup };
const pixelBytes: Partial<Record<GPUTextureFormat, number>> = {
  rgba8unorm: 4, rgba16float: 8, r32float: 4, rg8uint: 2, r32uint: 4, depth16unorm: 2,
};
function sameResource(a: GPUBindingResource, b: GPUBindingResource): boolean {
  if (a === b) return true;
  if ("buffer" in a && "buffer" in b) return a.buffer === b.buffer && a.offset === b.offset && a.size === b.size;
  return false;
}

/** One engine per device/pane. Owns volume residency, reusable hit layers and producer pipelines, never UI state. */
export class SurfaceEngine {
  private readonly fields = new Map<object, FieldHeld>();
  private readonly targets = new Map<object, TargetHeld>();
  private readonly programs = new WeakMap<SurfaceProgram, GPURenderPipeline>();
  private readonly direct = new WeakMap<SurfaceProgram, Map<string, GPURenderPipeline>>();
  private readonly bindings = new WeakMap<object, Binding>();
  readonly sampler: GPUSampler;
  uploaded = 0;

  constructor(private readonly device: GPUDevice) {
    this.sampler = device.createSampler({ addressModeU:"repeat",addressModeV:"repeat",addressModeW:"repeat", minFilter: "linear", magFilter: "linear" });
  }

  field(source: SurfaceField): ResidentField {
    const floats = source.data instanceof Float32Array;
    if (floats !== (source.format === "r32float") || (floats && source.extrema !== "none")) {
      throw new Error("Surface fields require RGBA8 bytes with optional extrema, or R32F values without extrema");
    }
    if (source.data.byteLength !== 4 * source.size[0] * source.size[1] * source.size[2]) {
      throw new Error("Surface field byte length does not match its dimensions");
    }
    let held = this.fields.get(source.key);
    if (held && (source.size.some((n, i) => n !== held!.source.size[i]) || source.volume !== held.source.volume || (source.format ?? "rgba8unorm") !== (held.source.format ?? "rgba8unorm"))) {
      held.textures.forEach(t => t.destroy()); this.fields.delete(source.key); held = undefined;
    }
    if (held && (source.volume || source.version === held.source.version)) return held;
    if (!held) {
      const texture = this.device.createTexture({ label: source.name, size: source.size,
        dimension: source.volume ? "3d" : "2d", format: source.format ?? "rgba8unorm",
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
      const view = texture.createView();
      held = { source, view, high: view, low: view, textures: [texture], bytes: source.data.byteLength, brickBytes: 0 };
      this.fields.set(source.key, held);
    }
    const [width, height] = source.size;
    this.device.queue.writeTexture({ texture: held.textures[0] }, source.data,
      { bytesPerRow: width * 4, rowsPerImage: height }, source.size);
    this.uploaded += source.data.byteLength;
    if (source.extrema !== "none") {
      const curve = source.extrema === "curve";
      const bricks = surfaceBricks(source.data as Uint8Array, source.size, curve);
      for (const [which, data] of [["high", bricks.high], ...(curve ? [["low", bricks.low] as const] : [])] as const) {
        const texture = this.device.createTexture({ label: "surface brick " + which, size: bricks.size, dimension: "3d",
          format: curve ? "rgba8unorm" : "r8unorm", usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
        this.device.queue.writeTexture({ texture }, data, { bytesPerRow: bricks.size[0] * (curve ? 4 : 1), rowsPerImage: bricks.size[1] }, bricks.size);
        held.textures.push(texture); held[which] = texture.createView();
        held.brickBytes += data.byteLength; this.uploaded += data.byteLength;
      }
    }
    held.source = source;
    return held;
  }

  /** High-water crop capacity, rounded to 128 px. Camera motion never shrinks or rebuilds a resident target. */
  target(key: object, width: number, height: number, formats: readonly GPUTextureFormat[], name: string,
    depth = false, storage = false): SurfaceTarget {
    let target = this.targets.get(key);
    if (target && (target.formats.join() !== formats.join() || target.width < width || target.height < height)) {
      width = Math.max(width, target.width); height = Math.max(height, target.height);
      target.textures.forEach(t => t.destroy()); this.targets.delete(key); target = undefined;
    }
    if (target) return target;
    width = Math.max(128, Math.ceil(width / 128) * 128); height = Math.max(128, Math.ceil(height / 128) * 128);
    const textures = formats.map(format => this.device.createTexture({ label: `${name} ${format}`, size: [width, height], format,
      usage: GPUTextureUsage.TEXTURE_BINDING | (storage ? GPUTextureUsage.STORAGE_BINDING : GPUTextureUsage.RENDER_ATTACHMENT) }));
    const views = textures.map(t => t.createView());
    target = { width, height, textures, views, formats, name,
      bytes: width * height * formats.reduce((n, f) => n + pixelBytes[f]!, 0),
      attachments: views.slice(0, depth ? -1 : undefined).map(view => ({ view, loadOp: "clear", storeOp: "store", clearValue: [0, 0, 0, 0] })),
      ...(depth ? { depth: { view: views.at(-1)!, depthLoadOp: "clear", depthStoreOp: "discard", depthClearValue: 1 } as GPURenderPassDepthStencilAttachment } : {}),
    };
    this.targets.set(key, target);
    return target;
  }

  layer(key: object, width: number, height: number, labels: boolean): SurfaceTarget {
    return this.target(key, width, height, labels ? ["rgba8unorm", "r32float", "rg8uint"] : ["rgba8unorm", "r32float"], "surface hit layer");
  }

  /** Bind groups/views survive uniform writes. Invalidation follows GPU resource identity, including buffer growth. */
  bind(key: object, layout: GPUBindGroupLayout, entries: GPUBindGroupEntry[]): GPUBindGroup {
    let held = this.bindings.get(key);
    if (!held || held.layout !== layout || held.entries.length !== entries.length ||
      entries.some((e, i) => e.binding !== held!.entries[i].binding || !sameResource(e.resource, held!.entries[i].resource))) {
      held = { layout, entries, group: this.device.createBindGroup({ label: "surface binding", layout, entries }) };
      this.bindings.set(key, held);
    }
    return held.group;
  }

  build(encoder: GPUCommandEncoder, program: SurfaceProgram, target: SurfaceTarget, bind: GPUBindGroup,
    offset: number, width: number, height: number, stamps?: GPURenderPassTimestampWrites): void {
    let pipeline = this.programs.get(program);
    if (!pipeline) {
      const module = this.device.createShaderModule({ label: "surface producer", code: program.code });
      pipeline = this.device.createRenderPipeline({ label: "surface producer", layout: this.device.createPipelineLayout({ bindGroupLayouts: [program.layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: program.labels ? "produce" : "produceFill", constants:program.constants,
          targets: [{ format: "rgba8unorm" }, { format: "r32float" }, ...(program.labels ? [{ format: "rg8uint" as const }] : [])] } });
      this.programs.set(program, pipeline);
    }
    const pass = encoder.beginRenderPass({ label: "surface producer", colorAttachments: target.attachments, timestampWrites: stamps });
    pass.setScissorRect(0, 0, Math.max(1, width), Math.max(1, height));
    pass.setPipeline(pipeline); pass.setBindGroup(0, bind, [offset]); pass.draw(3); pass.end();
  }

  /** A sole fill consumer needs no intermediate. Same producer/traversal, directly into the scene pass. */
  draw(pass: GPURenderPassEncoder, program: SurfaceProgram, bind: GPUBindGroup, offset: number,
    colour: GPUTextureFormat, depth: GPUTextureFormat, samples: number): void {
    let pipelines = this.direct.get(program);
    if (!pipelines) { pipelines = new Map(); this.direct.set(program, pipelines); }
    const key = `${colour}/${depth}/${samples}`;
    let pipeline = pipelines.get(key);
    if (!pipeline) {
      const module = this.device.createShaderModule({ label: "surface direct producer", code: program.code });
      pipeline = this.device.createRenderPipeline({ label: "surface direct producer", layout: this.device.createPipelineLayout({ bindGroupLayouts: [program.layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "present", constants:program.constants, targets: [{ format: colour,
          blend: { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
            alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } } }] },
        multisample: { count: samples }, depthStencil: { format: depth, depthCompare: "less-equal", depthWriteEnabled: false } });
      pipelines.set(key, pipeline);
    }
    pass.setPipeline(pipeline); pass.setBindGroup(0, bind, [offset]); pass.draw(3);
  }

  retain(fields: ReadonlySet<object>, layers: ReadonlySet<object>): void {
    for (const [key, held] of this.fields) if (!fields.has(key)) { held.textures.forEach(t => t.destroy()); this.fields.delete(key); }
    for (const [key, held] of this.targets) if (!layers.has(key)) { held.textures.forEach(t => t.destroy()); this.targets.delete(key); }
  }
  resize(): void {
    for (const target of this.targets.values()) target.textures.forEach(t => t.destroy());
    this.targets.clear();
  }
  held(): Record<string, number> {
    const bytes: Record<string, number> = {};
    const add = (name: string, n: number) => { bytes[name] = (bytes[name] ?? 0) + n; };
    for (const held of this.fields.values()) { add(held.source.name, held.bytes); add("surface bricks", held.brickBytes); }
    for (const held of this.targets.values()) add(held.name, held.bytes);
    return bytes;
  }
  dispose(): void { this.retain(new Set(), new Set()); }
}
