import { DENSITY_COMPOSITE } from "./shader-density";
import { densityDepth } from "./shader-density-depth";

const blend: GPUBlendState = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } };

/** The scene kept, laid again under a band drawn alone. */
const KEPT_SCENE = /* wgsl */ `
@group(0) @binding(0) var scene: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
 let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn copy(@builtin(position) at: vec4f) -> @location(0) vec4f { return textureLoad(scene, vec2i(at.xy), 0); }
`;

/** The last finished surface, stretched to the frame's size, under the rows not yet marched. */
const LAST_SURFACE = /* wgsl */ `
struct Last { crop: vec4f, scale: vec4f };
@group(0) @binding(0) var<uniform> last: Last;
@group(0) @binding(1) var accumulation: texture_2d<f32>;
@group(0) @binding(2) var revealage: texture_2d<f32>;
@vertex fn vertex(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
 let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u)); return vec4f(p * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn lay(@builtin(position) at: vec4f) -> @location(0) vec4f {
 let p = floor(at.xy * last.scale.xy) - last.crop.xy;
 if (any(p < vec2f(0.0)) || any(p >= last.crop.zw)) { discard; }
 let sum = textureLoad(accumulation, vec2i(p), 0);
 return vec4f(sum.rgb / max(sum.a, 1e-5), 1.0 - exp(-textureLoad(revealage, vec2i(p), 0).r));
}
`;

interface Copy { layout: GPUBindGroupLayout; pipeline: GPURenderPipeline }

/** The render pipelines a density's frames are laid with (`gpu/density.ts`), each made when first asked for, by the samples a pixel it draws into. */
export class DensityPipelines {
  private readonly depths = new Map<number, Copy>();
  private readonly outlines = new Map<string, GPURenderPipeline>();
  private readonly composites = new Map<string, GPURenderPipeline>();
  private readonly module: GPUShaderModule;
  private kept: Copy | null = null;
  private readonly lasts = new Map<number, Copy>();

  constructor(private readonly device: GPUDevice, private readonly format: GPUTextureFormat, private readonly layout: GPUBindGroupLayout) {
    this.module = device.createShaderModule({ code: DENSITY_COMPOSITE });
  }

  /** The opaque depth copied from a frame of `samples` a pixel. */
  depthCopy(samples: number): Copy {
    let made = this.depths.get(samples);
    if (!made) {
      const d = this.device;
      const layout = d.createBindGroupLayout({ entries: [
        { binding: 0, visibility: 2, texture: { sampleType: "depth", multisampled: samples > 1 } },
        { binding: 1, visibility: 2, buffer: {} },
      ] });
      const module = d.createShaderModule({ code: densityDepth(samples) });
      made = { layout, pipeline: d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "copy", targets: [{ format: "r32float" }] } }) };
      this.depths.set(samples, made);
    }
    return made;
  }

  /** The contour lines' pipeline. */
  outline(depthFormat: GPUTextureFormat, opaque: boolean, samples: number): GPURenderPipeline {
    const key = `${depthFormat}/${opaque}/${samples}`;
    let pipeline = this.outlines.get(key);
    if (!pipeline) {
      const { module } = this;
      pipeline = this.device.createRenderPipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "outline", targets: [{ format: this.format, blend }] },
        multisample: { count: samples }, depthStencil: { format: depthFormat, depthCompare: "less-equal", depthWriteEnabled: opaque },
      });
      this.outlines.set(key, pipeline);
    }
    return pipeline;
  }

  /** The surfaces' overlay, in a pass of its own or, with `depth`, in the scene's. */
  composite(depth: GPUTextureFormat | undefined, samples: number): GPURenderPipeline {
    const key = `${depth ?? "none"}/${samples}`;
    let pipeline = this.composites.get(key);
    if (!pipeline) {
      const { module } = this;
      pipeline = this.device.createRenderPipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "composite", targets: [{ format: this.format, blend }] },
        multisample: { count: samples }, ...(depth ? { depthStencil: { format: depth, depthCompare: "always" as const, depthWriteEnabled: false } } : {}),
      });
      this.composites.set(key, pipeline);
    }
    return pipeline;
  }

  /** The last finished surface laid under a march's rows to come, into a pass of `samples` a pixel. */
  last(samples: number): Copy {
    let made = this.lasts.get(samples);
    if (!made) {
      const d = this.device;
      const layout = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: 2, buffer: {} },
        ...[1, 2].map(binding => ({ binding, visibility: 2, texture: { sampleType: "unfilterable-float" as const } }))] });
      const module = d.createShaderModule({ code: LAST_SURFACE });
      made = { layout, pipeline: d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "lay", targets: [{ format: this.format, blend }] }, multisample: { count: samples } }) };
      this.lasts.set(samples, made);
    }
    return made;
  }

  /** The kept scene laid again. */
  keptCopy(): Copy {
    if (!this.kept) {
      const d = this.device;
      const layout = d.createBindGroupLayout({ entries: [{ binding: 0, visibility: 2, texture: { sampleType: "unfilterable-float" } }] });
      const module = d.createShaderModule({ code: KEPT_SCENE });
      this.kept = { layout, pipeline: d.createRenderPipeline({ layout: d.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "copy", targets: [{ format: this.format }] } }) };
    }
    return this.kept;
  }
}
