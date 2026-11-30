import { Matrix4 } from "three";
import { FRAME_GROUP, GROUP_BYTES, VIEW } from "./shaders";
import type { DrawerContext, FrameView, Item } from "./drawer-context";
import type { FarCells } from "../far-cells-mesh";

/**
 * The far copies of a large repeat as one periodic volume, while a moving frame is drawn smaller
 * (`spec/rendering/full-view.md`, "Far cells as one volume").
 *
 * The cell under study is baked once into `n`^3 voxels (`viewer/far-cells.ts`). A frame drawn smaller leaves the far
 * copies' bonds, markers and small atoms out (`farCopy`); this marches every pixel through the block they fill, past
 * the near 3 x 3 x 3, front to back, through the baked medium: the first solid a ray meets at the copies' opacity, the
 * see-through in front of it over it, each fogged at its depth, until the pixel is 97 % covered or the opaque depth is
 * reached. It marches at half the frame's resolution, a ray for each 2 x 2 pixels, and is laid over the picture
 * smoothly. Its cost follows the pixels drawn, not the copies. At rest, and in every exact draw, the copies are drawn themselves and this draws nothing.
 */
const SHADER = FRAME_GROUP + /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> group: Group;
@group(0) @binding(2) var cells: texture_3d<f32>;
@group(0) @binding(3) var opaqueDepth: texture_depth_2d;
struct Far { inverseView: mat4x4f, low: vec3f, voxels: f32, high: vec3f, steps: f32, overlay: f32, pad0: f32, pad1: f32, pad2: f32 };
@group(0) @binding(4) var<uniform> far: Far;
` + VIEW + /* wgsl */ `
fn fogged(color: vec3f, viewDepth: f32) -> vec3f {
  if (group.fogLevel <= 0.0) { return color; }
  let span = max(group.fogFar - group.fogNear, 1e-6);
  let t = clamp((viewDepth - group.fogNear) / span, 0.0, 1.0) * group.fogLevel;
  return mix(color, group.fogColor, 1.0 - exp(-t * t));
}
struct Pixel { @builtin(position) position: vec4f };
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Pixel {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return Pixel(vec4f(p[i], 0, 1));
}
// Where a ray leaves the box [low, high), from inside it.
fn leave(o: vec3f, d: vec3f, low: vec3f, high: vec3f) -> f32 {
  let safe = select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
  let far = max((low - o) / safe, (high - o) / safe);
  return min(min(far.x, far.y), far.z);
}
// Each march pixel stands for the 2 x 2 full pixels it covers: its ray through their middle, stopped at the nearest of
// their opaque depths.
@fragment fn march(pixel: Pixel) -> @location(0) vec4f {
  let corner = vec2i(floor(pixel.position.xy)) * 2;
  let at = vec2f(corner) + 1.0 + frame.origin;
  let P = frame.projection; let flat = P[3][3] > 0.5;
  let ndc = vec2f(2.0 * at.x / frame.extent.x - 1.0, 1.0 - 2.0 * at.y / frame.extent.y);
  let xy = (ndc - select(-P[2].xy, P[3].xy, flat)) / vec2f(P[0][0], P[1][1]);
  let ray = select(normalize(vec3f(xy, -1.0)), vec3f(0.0, 0.0, -1.0), flat);
  let start = select(vec3f(0.0), vec3f(xy, 0.0), flat);
  let meshStart = (far.inverseView * vec4f(start, 1.0)).xyz;
  let meshRay = normalize((far.inverseView * vec4f(ray, 0.0)).xyz);
  let o = frame.farInverse * meshStart;
  let d = frame.farInverse * meshRay;
  let safe = select(d, vec3f(1e-12), abs(d) < vec3f(1e-12));
  let a = (far.low - o) / safe; let b = (far.high - o) / safe;
  var t = max(max(min(a.x, b.x), min(a.y, b.y)), max(min(a.z, b.z), 0.0));
  let end = min(min(max(a.x, b.x), max(a.y, b.y)), max(a.z, b.z));
  if (end <= t) { discard; }
  let last = vec2i(textureDimensions(opaqueDepth)) - 1;
  let wall = min(min(textureLoad(opaqueDepth, min(corner, last), 0), textureLoad(opaqueDepth, min(corner + vec2i(1, 0), last), 0)),
    min(textureLoad(opaqueDepth, min(corner + vec2i(0, 1), last), 0), textureLoad(opaqueDepth, min(corner + vec2i(1, 1), last), 0)));
  let stride = 1.0 / (far.voxels * max(max(abs(d.x), abs(d.y)), abs(d.z)));
  // A step crosses about one voxel. As the copies are drawn at rest, the first solid (atom or stick) a ray meets
  // writes its depth and shows at the copies' opacity; the see-through (markers, walls, polyhedra) in front of it lies
  // over it. unmet: the share of rays that have met no solid yet; through: what the see-through met so far lets past.
  var sum = vec4f(0.0);
  var unmet = 1.0;
  var through = 1.0;
  // The overlay (density surfaces), laid over all the rest as the density is, crossed to the opaque depth.
  var over = vec4f(0.0);
  var overThrough = select(0.0, 1.0, far.overlay > 0.5);
  let size = i32(far.voxels);
  for (var i = 0; i < i32(far.steps) && t < end; i++) {
    let p = o + d * t;
    // The near 3 x 3 x 3 is drawn itself, but for the density outside the cell under study, which the overlay gives there too.
    let near = all(p >= vec3f(-1.0)) && all(p < vec3f(2.0));
    let home = all(p >= vec3f(0.0)) && all(p < vec3f(1.0));
    if (near && (overThrough <= 0.0 || home)) {
      t = leave(p, d, select(vec3f(-1.0), vec3f(0.0), home), select(vec3f(2.0), vec3f(1.0), home)) + t + 1e-4;
      continue;
    }
    let view = (group.modelView * vec4f(meshStart + meshRay * t, 1.0)).xyz;
    if (depthOf(view) > wall) { break; }
    let cell = min(vec3i((p - floor(p)) * far.voxels), vec3i(size - 1));
    if (overThrough > 0.0) {
      let layer = textureLoad(cells, cell + vec3i(0, 0, 2 * size), 0);
      if (layer.a > 0.0) {
        let alpha = 1.0 - exp(-layer.a * stride);
        over += overThrough * vec4f(fogged(layer.rgb, -view.z) * alpha, alpha);
        overThrough *= 1.0 - alpha;
      }
    }
    if (near) {
      if (overThrough < 0.03) { break; }
      t += stride;
      continue;
    }
    let sheet = textureLoad(cells, cell + vec3i(0, 0, size), 0);
    if (sheet.a > 0.0) {
      let alpha = 1.0 - exp(-sheet.a * stride);
      sum += unmet * through * vec4f(fogged(sheet.rgb, -view.z) * alpha, alpha);
      through *= 1.0 - alpha;
    }
    let solid = textureLoad(cells, cell, 0);
    if (solid.a > 0.0) {
      let met = unmet * (1.0 - exp(-solid.a * stride));
      sum += met * through * group.opacity * vec4f(fogged(solid.rgb, -view.z), 1.0);
      unmet -= met;
    }
    if (unmet * through < 0.03 && overThrough < 0.03) { break; }
    t += stride;
  }
  sum = over + (1.0 - over.a) * sum;
  return sum;
}
`;

/** The half-resolution march laid over the full picture, its four nearest values blended. */
const LAY = /* wgsl */ `
@group(0) @binding(0) var marched: texture_2d<f32>;
@group(0) @binding(1) var blend: sampler;
struct Pixel { @builtin(position) position: vec4f };
@vertex fn vertex(@builtin(vertex_index) i: u32) -> Pixel {
  let p = array<vec2f, 3>(vec2f(-1, -1), vec2f(3, -1), vec2f(-1, 3));
  return Pixel(vec4f(p[i], 0, 1));
}
@fragment fn lay(pixel: Pixel) -> @location(0) vec4f {
  let colour = textureSampleLevel(marched, blend, pixel.position.xy * 0.5 / vec2f(textureDimensions(marched)), 0.0);
  if (colour.a <= 0.0) { discard; }
  return colour;
}
`;

export class FarVolume {
  private readonly layout: GPUBindGroupLayout;
  private readonly pipelines = new Map<GPUTextureFormat, GPURenderPipeline>();
  private readonly uniform: GPUBuffer;
  private texture: GPUTexture | null = null;
  private baked: Float32Array | null = null;
  private marched: GPUTexture | null = null;
  private marchPipeline: GPURenderPipeline | null = null;
  private layLayout: GPUBindGroupLayout | null = null;
  private sampler: GPUSampler | null = null;

  constructor(private readonly ctx: DrawerContext) {
    const d = ctx.device;
    this.layout = d.createBindGroupLayout({ label: "far volume", entries: [
      { binding: 0, visibility: 2, buffer: {} },
      { binding: 1, visibility: 2, buffer: { hasDynamicOffset: true } },
      { binding: 2, visibility: 2, texture: { viewDimension: "3d", sampleType: "unfilterable-float" } },
      { binding: 3, visibility: 2, texture: { sampleType: "depth" } },
      { binding: 4, visibility: 2, buffer: {} },
    ] });
    this.uniform = d.createBuffer({ label: "far volume", size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  /**
   * End `open`, march the far cells into `target` against `depth` (single-sampled, as a moving frame drawn smaller is),
   * and return a pass begun again on the same targets. Nothing is drawn, and `open` comes back as it is, at rest.
   */
  composite(encoder: GPUCommandEncoder, open: GPURenderPassEncoder, items: readonly Item[], view: FrameView, depth: GPUTexture,
    target: GPUTextureView, again: () => GPURenderPassEncoder): GPURenderPassEncoder {
    const item = items.find((entry) => entry.kind === "far-volume");
    const cells = item?.farCells;
    if (!item || !cells || (view.share ?? 1) >= 1 || depth.sampleCount !== 1) return open;
    open.end();
    const n = cells.voxels;
    this.medium(cells);
    const data = new Float32Array(28);
    data.set(new Matrix4().copy(item.modelView).invert().elements, 0);
    data.set(cells.low, 16); data[19] = n; data.set(cells.high, 20); data[23] = cells.steps; data[24] = cells.overlay ? 1 : 0;
    this.ctx.device.queue.writeBuffer(this.uniform, 0, data);
    const dev = this.ctx.device;
    if (!this.marchPipeline) {
      const module = dev.createShaderModule({ label: "far volume", code: SHADER });
      this.marchPipeline = dev.createRenderPipeline({ label: "far volume", layout: dev.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
        vertex: { module, entryPoint: "vertex" }, fragment: { module, entryPoint: "march", targets: [{ format: "rgba16float" }] },
        primitive: { topology: "triangle-list" } });
      this.layLayout = dev.createBindGroupLayout({ label: "far volume lay", entries: [
        { binding: 0, visibility: 2, texture: { sampleType: "float" } }, { binding: 1, visibility: 2, sampler: { type: "filtering" } }] });
      this.sampler = dev.createSampler({ magFilter: "linear", minFilter: "linear" });
    }
    let lay = this.pipelines.get(this.ctx.format);
    if (!lay) {
      const module = dev.createShaderModule({ label: "far volume lay", code: LAY });
      lay = dev.createRenderPipeline({ label: "far volume lay", layout: dev.createPipelineLayout({ bindGroupLayouts: [this.layLayout!] }),
        vertex: { module, entryPoint: "vertex" },
        fragment: { module, entryPoint: "lay", targets: [{ format: this.ctx.format, blend: {
          color: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
          alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } } }] },
        primitive: { topology: "triangle-list" } });
      this.pipelines.set(this.ctx.format, lay!);
    }
    const halfWidth = Math.ceil(depth.width / 2), halfHeight = Math.ceil(depth.height / 2);
    if (!this.marched || this.marched.width !== halfWidth || this.marched.height !== halfHeight) {
      this.marched?.destroy();
      this.marched = dev.createTexture({ label: "far volume marched", size: [halfWidth, halfHeight], format: "rgba16float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    }
    const marched = this.marched!;
    const march = encoder.beginRenderPass({ label: "far volume", colorAttachments: [{ view: marched.createView(), loadOp: "clear", storeOp: "store",
      clearValue: { r: 0, g: 0, b: 0, a: 0 } }], timestampWrites: this.ctx.stampsFor("far-volume") });
    march.setPipeline(this.marchPipeline!);
    march.setBindGroup(0, dev.createBindGroup({ layout: this.layout, entries: [
      { binding: 0, resource: { buffer: this.ctx.frameBuffer } },
      { binding: 1, resource: { buffer: this.ctx.groupBuffer, size: GROUP_BYTES } },
      { binding: 2, resource: this.texture!.createView() },
      { binding: 3, resource: depth.createView({ aspect: "depth-only" }) },
      { binding: 4, resource: { buffer: this.uniform } },
    ] }), [items.indexOf(item) * GROUP_BYTES]);
    march.draw(3);
    march.end();
    const laid = encoder.beginRenderPass({ label: "far volume lay", colorAttachments: [{ view: target, loadOp: "load", storeOp: "store" }] });
    laid.setPipeline(lay!);
    laid.setBindGroup(0, dev.createBindGroup({ layout: this.layLayout!, entries: [
      { binding: 0, resource: marched.createView() }, { binding: 1, resource: this.sampler! }] }));
    laid.draw(3);
    laid.end();
    return again();
  }

  /** The baked medium on the card, uploaded again whenever it is baked again; the density's march reads it too. */
  medium(cells: FarCells): GPUTexture {
    const n = cells.voxels;
    if (this.baked !== cells.data || !this.texture) {
      this.texture?.destroy();
      this.texture = this.ctx.device.createTexture({ label: "far cells", size: [n, n, 3 * n], dimension: "3d", format: "rgba32float",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
      this.ctx.device.queue.writeTexture({ texture: this.texture }, cells.data, { bytesPerRow: n * 16, rowsPerImage: n }, [n, n, 3 * n]);
      this.baked = cells.data;
    }
    return this.texture!;
  }

  dispose(): void {
    this.texture?.destroy();
    this.marched?.destroy();
    this.uniform.destroy();
  }
}
