import { htmlBoot } from "../../state/html-boot";
import { Box3, Matrix3, Matrix4, Vector3, type Data3DTexture, type DataTexture, type ShaderMaterial } from "three";
import type { RegionOutline } from "../gl/region-outline";
import { channels } from "../../lib/color";
import { GROUP_SIZE } from "./shader-common";
import { drawnSize, type DrawerContext, type FrameView, type Item } from "./drawer-context";
import { REGION_PRODUCER, REGION_RESOLVE, REGION_BLOCK_MARCH } from "./shader-region";
import { REGION_EDGE, REGION_COMPUTED_COMPOSITE, REGION_EDGE_COMPUTE } from "./shader-region-edge";
import { SurfaceEngine, type SurfaceTarget, type SurfaceProgram } from "./surface-engine";
import { SurfaceResolve, type ResolveProgram } from "./surface-resolve";
import { residentPyramid } from "./surface-pyramid";
import { RegionBake } from "./region-bake";
import { regionDetail } from "../region-detail";

const UNIFORM_BYTES = 512;
/** The fractional box of the cell under study and its neighbours, the cell under study at the origin. */
const NEAR_LOW = -1, NEAR_HIGH = 2;
type Rect = [number, number, number, number];
interface Draw {
  item: Item; offset: number; rect: Rect; target: SurfaceTarget | null;
  uniform: GPUBuffer; data: Float32Array; producer: GPUBindGroup; composite: GPUBindGroup; resolve: GPUBindGroup | null; marching: GPUBindGroup | null;
  producerKey: object; compositeKey: object; resolveKey: object; marchKey: object; program: SurfaceProgram;
}
const blend: GPUBlendState = { color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
  alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } };

/** Region/Channel style adapter. All volume residency and hit building belongs to SurfaceEngine. */
export class Regions {
  private readonly engine: SurfaceEngine;
  private readonly bake: RegionBake;
  private readonly draws = new Map<ShaderMaterial, Draw>();
  private active: Draw[] = [];
  private readonly pipelines = new Map<string, GPURenderPipeline>();
  private readonly marchLayout: GPUBindGroupLayout;
  private readonly compositeLayout: GPUBindGroupLayout;
  private readonly edgeLayout: GPUBindGroupLayout;
  private readonly computeLayout: GPUBindGroupLayout;
  /** The shared screen resolve of the halved hit layer (surface-resolve.ts). */
  private readonly resolver: SurfaceResolve;
  /** Whether the hit layer is drawn at half the screen's resolution along each axis and resolved on the full frame; never for a picture. */
  private halved = false;
  private layerWidth = 0;
  private readonly programs = new Map<string,SurfaceProgram>();
  private readonly compositeModule: GPUShaderModule;
  private readonly edgeModule: GPUShaderModule;
  private computePipeline: GPUComputePipeline | null = null;
  private readonly edgeUniform: GPUBuffer;
  private readonly edgeData = new Float32Array(UNIFORM_BYTES / 4);
  private readonly matrix = new Matrix4();
  private readonly point = new Vector3();
  private lineColour: string | null = null;
  private lineRGB: number[] = [0, 0, 0];
  private lineHasColour = false;
  private readonly emptyLabels: GPUTexture;
  private readonly emptyEdges: GPUTexture;
  private readonly labelView: GPUTextureView;
  private readonly ownerView: GPUTextureView;
  private outlined: Item | null = null;
  private rect: Rect = [0, 0, 1, 1];
  private edgeRect: Rect = [0, 0, 1, 1];
  private single = false;
  private computed = false;
  private depthFormat: GPUTextureFormat = "depth32float";
  private edgeBind: GPUBindGroup | null = null;
  private computeBind: GPUBindGroup | null = null;
  private nearest: SurfaceTarget | null = null;
  private owners: SurfaceTarget | null = null;
  private readonly nearestKey = {};
  private readonly scratchKey = {};
  private readonly ownersKey = {};
  private readonly edgeKey = {};
  private readonly computeKey = {};
  private pane = "";
  private size: [number, number] = [1, 1];

  constructor(private readonly ctx: DrawerContext) {
    const d = ctx.device as GPUDevice;
    this.engine = new SurfaceEngine(d);
    this.bake = new RegionBake(d, this.engine);
    this.edgeUniform = d.createBuffer({ label: "surface edge uniforms", size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.emptyLabels = d.createTexture({ size: [1, 1], format: "rg8uint", usage: GPUTextureUsage.TEXTURE_BINDING });
    this.emptyEdges = d.createTexture({ size: [1, 1], format: "r32uint", usage: GPUTextureUsage.TEXTURE_BINDING });
    this.labelView = this.emptyLabels.createView(); this.ownerView = this.emptyEdges.createView();
    const common: GPUBindGroupLayoutEntry[] = [
      { binding: 0, visibility: 3, buffer: { type: "uniform" } },
      { binding: 1, visibility: 3, buffer: { type: "uniform", hasDynamicOffset: true } },
      { binding: 2, visibility: 3, buffer: { type: "uniform" } },
    ];
    this.marchLayout = d.createBindGroupLayout({ entries: [...common.map(e => ({ ...e, visibility: 7 })),
      ...[3, 4, 5, 9, 14].map(binding => ({ binding, visibility: 6, texture: { viewDimension: "3d" as const } })),
      { binding: 6, visibility: 6, texture: {} }, { binding: 7, visibility: 6, sampler: {} },
      { binding: 8, visibility: 6, texture: { viewDimension: "3d", sampleType: "uint" } },
      { binding:13, visibility:6, texture:{viewDimension:"3d",sampleType:"unfilterable-float"} },
    ] });
    this.compositeLayout = d.createBindGroupLayout({ entries: [...common,
      { binding: 3, visibility: 2, texture: { sampleType: "unfilterable-float" } },
      { binding: 4, visibility: 2, texture: { sampleType: "uint" } },
      ...[5, 6].map(binding => ({ binding, visibility: 2, texture: {} })),
      { binding: 8, visibility: 2, texture: { sampleType: "uint" } },
      { binding:13, visibility:2, texture:{viewDimension:"3d",sampleType:"unfilterable-float"} },
      ...[9, 10].map(binding => ({ binding, visibility: 2, buffer: { type: "read-only-storage" as const } })),
    ] });
    this.edgeLayout = d.createBindGroupLayout({ entries: [...common, ...[3, 4].map(binding => ({ binding, visibility: 2, texture: {} }))] });
    this.computeLayout = d.createBindGroupLayout({ entries: [
      ...common.map(e => ({ ...e, visibility: 4 })),
      { binding: 3, visibility: 4, texture: { sampleType: "unfilterable-float" } },
      { binding: 4, visibility: 4, texture: { sampleType: "uint" } },
      { binding: 7, visibility: 4, storageTexture: { access: "write-only", format: "r32uint" } },
      ...[9, 10, 11].map(binding => ({ binding, visibility: 4, buffer: { type: "read-only-storage" as const } })),
    ] });
    this.resolver = new SurfaceResolve(d, this.marchLayout, () => ctx.redraw());
    this.compositeModule = d.createShaderModule({ label: "region hit consumers", code: REGION_COMPUTED_COMPOSITE });
    this.edgeModule = d.createShaderModule({ label: "region nearest edges", code: REGION_EDGE });
  }

  private pipeline(kind: "fill" | "gather" | "edge"): GPURenderPipeline {
    const key = kind + this.depthFormat + this.single + this.computed + this.ctx.samples;
    let pipeline = this.pipelines.get(key);
    if (pipeline) return pipeline;
    const gather = kind === "gather";
    const separate = kind === "edge" && !this.single;
    const module = separate ? this.edgeModule : this.compositeModule;
    pipeline = this.ctx.device.createRenderPipeline({ label: `region ${kind}`, layout: this.ctx.device.createPipelineLayout({ bindGroupLayouts: [separate ? this.edgeLayout : this.compositeLayout] }),
      vertex: { module, entryPoint: "vertex" },
      fragment: { module, entryPoint: gather ? "gather" : kind === "fill" ? "composite" : this.computed ? "computedEdge" : "edge",
        targets: gather ? [{ format: "rgba16float" }, { format: "rgba8unorm" }] : [{ format: this.ctx.format, blend }] },
      primitive: { topology: "triangle-list" }, multisample: { count: gather ? 1 : this.ctx.samples },
      depthStencil: { format: gather ? "depth16unorm" : this.depthFormat, depthWriteEnabled: gather, depthCompare: "less-equal" },
    });
    this.pipelines.set(key, pipeline!); return pipeline!;
  }

  private marchReads(): GPUBindGroupEntry[] {
    const m = this.resolver.reads(this.halved);
    return [{ binding: 9, resource: { buffer: m.index } }, { binding: 10, resource: { buffer: m.refined } }];
  }
  private static readonly RESOLVED = new WeakMap<SurfaceProgram, ResolveProgram>();
  /** A region program as the shared resolve takes it. */
  private resolved(program: SurfaceProgram): ResolveProgram {
    let made = Regions.RESOLVED.get(program);
    if (!made) Regions.RESOLVED.set(program, made = { computeCode: REGION_BLOCK_MARCH, fillCode: REGION_RESOLVE, constants: program.constants });
    return made;
  }

  /** Project all eight box corners; never trim a box reaching the eye. Coordinates are local to the current tile. */
  private bounds(item: Item, view: FrameView, margin: number): Rect {
    const [width, height] = drawnSize(view);
    const geometry = item.geometry!;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = (view.share ?? 1) < 1 ? this.nearBox(item, geometry.boundingBox!) : geometry.boundingBox!;
    let left = width, top = height, right = 0, bottom = 0;
    const p = this.point;
    for (let bits = 0; bits < 8; bits++) {
      p.set(bits & 1 ? box.max.x : box.min.x, bits & 2 ? box.max.y : box.min.y, bits & 4 ? box.max.z : box.min.z).applyMatrix4(item.modelView);
      if (p.z >= 0) return [0, 0, width, height];
      p.applyMatrix4(view.projection);
      const x = (p.x + 1) * view.width / 2 - (view.tile?.left ?? 0);
      const y = (1 - p.y) * view.height / 2 - (view.tile?.top ?? 0);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    const x = Math.max(0, Math.min(width, Math.floor(left) - margin));
    const y = Math.max(0, Math.min(height, Math.floor(top) - margin));
    return [x, y, Math.max(0, Math.min(width, Math.ceil(right) + margin) - x), Math.max(0, Math.min(height, Math.ceil(bottom) + margin) - y)];
  }

  /** The cell under study and its neighbours, in the mesh's own space, within `whole`: what a moving frame drawn smaller marches. */
  private nearBox(item: Item, whole: Box3): Box3 {
    const fromFrac = new Matrix3().copy(item.material.uniforms.toFrac.value as Matrix3).invert();
    const near = new Box3();
    for (let bits = 0; bits < 8; bits++) {
      near.expandByPoint(new Vector3(bits & 1 ? NEAR_HIGH : NEAR_LOW, bits & 2 ? NEAR_HIGH : NEAR_LOW, bits & 4 ? NEAR_HIGH : NEAR_LOW).applyMatrix3(fromFrac));
    }
    return near.intersect(whole.clone());
  }

  private data(item: Item, view: FrameView, rect: Rect, data: Float32Array): Float32Array {
    const u = item.material.uniforms;
    const v = (name: string) => u[name].value;
    data.fill(0);
    data.set(this.matrix.copy(item.modelView).invert().elements, 0);
    data.set(this.matrix.setFromMatrix3(v("toFrac")).elements, 16);
    data.set(this.matrix.copy(item.modelView).invert().transpose().elements, 32);
    const a = v("regionShapeA"), b = v("regionShapeB");
    a.toArray(data, 48); data[51] = v("regionMix"); b.toArray(data, 52);
    v("regionSolid").toArray(data, 60);
    data[64] = v("regionLevel"); data[65] = v("regionFade"); data[66] = v("regionStep"); data[67] = v("regionInvert");
    data.set(rect, 68);
    data.set(this.rect, 84);
    v("regionLow").toArray(data,88); data[91]=+v("regionHoles"); v("regionHigh").toArray(data,92); v("regionLow").toArray(data,108);
    // While a frame is drawn smaller as the view moves, the far cells' regions come from the far volume
    // (`gpu/far-volume.ts`): the march keeps to the cell under study and its neighbours.
    if ((view.share ?? 1) < 1) for (let axis = 0; axis < 3; axis++) {
      data[88 + axis] = Math.max(data[88 + axis], NEAR_LOW); data[92 + axis] = Math.min(data[92 + axis], NEAR_HIGH);
    }
    v("regionCut").toArray(data,96); const op=v("regionOpacity").image;
    data.set([op.depth,op.height,op.width],100); data[103]=v("regionCutOn");
    const style = this.outlined?.material.userData.regionOutline as RegionOutline | undefined;
    const cssHeight = view.cssHeight || view.height;
    if (style) {
      data[72] = Math.max(0.5, style.width * view.height / cssHeight / 2); data[73] = +style.edges;
      data[74] = 4 * v("regionStep"); data[75] = style.opacity;
      if ((style.color ?? null) !== this.lineColour) {
        this.lineColour = style.color ?? null;
        const rgb = style.color ? channels(style.color) : null;
        this.lineRGB = rgb ? rgb.map(x => x / 255) : [0, 0, 0]; this.lineHasColour = Boolean(rgb);
      }
      data.set(this.lineRGB, 76); data[79] = +this.lineHasColour;
    }
    v("regionWarpScale").toArray(data, 112);
    data[80] = style?.creases ? 1 : 0;
    const geometry = item.geometry!;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    let near = Infinity, far = 0;
    for (let bits = 0; bits < 8; bits++) {
      this.point.set(bits & 1 ? box.max.x : box.min.x, bits & 2 ? box.max.y : box.min.y, bits & 4 ? box.max.z : box.min.z).applyMatrix4(item.modelView);
      near = Math.min(near, -this.point.z); far = Math.max(far, -this.point.z);
    }
    data[82] = Math.max(0, near); data[83] = Math.max(far, Math.max(0, near) + 1e-3);
    const scale = this.halved ? 2 : 1;
    data[104] = scale; data[105] = this.layerWidth; data[106] = Math.ceil(rect[2] / scale); data[107] = Math.ceil(rect[3] / scale);
    return data;
  }

  prepare(items: readonly Item[], view: FrameView, depthFormat: GPUTextureFormat): void {
    this.depthFormat = depthFormat; this.size = drawnSize(view);
    const regions = items.filter(item => item.kind === "regions");
    for (const [material, draw] of this.draws) if (!regions.some(item => item.material === material)) {
      draw.uniform.destroy(); this.draws.delete(material);
    }
    this.outlined = [...regions].reverse().find(item => item.material.userData.regionOutline) ?? null;
    this.single = regions.length === 1;
    const style = this.outlined?.material.userData.regionOutline as RegionOutline | undefined;
    const radius = Math.max(0.5, (style?.width ?? 0) * view.height / (view.cssHeight || view.height) / 2);
    const margin = style ? Math.ceil(radius) + 2 : 0;
    this.computed = Boolean(style) && this.single && radius <= 8 && htmlBoot("__CAVITAS_REGION_DIRECT__") !== true;
    // Where more than half the halved layer's blocks would be marched again (cells a few pixels across, edges everywhere), the full-resolution layer is cheaper: the next frames draw it, and halving is tried again a second later.
    // A picture, whole or a tile of one, is marched at full resolution: as sharp as it can be, and no list that a first frame might overfill.
    const own = regions.length ? this.bounds(regions[0], view, margin) : [0, 0, 1, 1];
    const blocks = Math.ceil(own[2] / 2) * Math.ceil(own[3] / 2);
    this.halved = this.single && (this.computed || !style) && Boolean(view.progressive) && this.resolver.halves(blocks) && htmlBoot("__CAVITAS_REGION_FULL__") !== true && htmlBoot("__CAVITAS_SURFACE_DIRECT__") !== true;
    const scale = this.halved ? 2 : 1;
    const pane = `${view.width},${view.height},${view.tile ? "tiles" : view.progressive ? "pane" : "picture"}`;
    if (pane !== this.pane) { this.engine.resize(); this.pane = pane; }
    const rects = regions.map(item => this.bounds(item, view, margin));
    const nonempty = rects.filter(r => r[2] > 0 && r[3] > 0);
    const x = Math.min(...nonempty.map(r => r[0])), y = Math.min(...nonempty.map(r => r[1]));
    this.rect = nonempty.length ? [x, y, Math.max(...nonempty.map(r => r[0] + r[2])) - x, Math.max(...nonempty.map(r => r[1] + r[3])) - y] : [0, 0, 1, 1];
    this.edgeRect = [...this.rect];
    if (view.tile && style) {
      const l = Math.min(margin, view.tile.left), t = Math.min(margin, view.tile.top);
      const r = Math.min(margin, view.width - view.tile.left - view.tile.width);
      const b = Math.min(margin, view.height - view.tile.top - view.tile.height);
      this.rect = [this.rect[0] - l, this.rect[1] - t, this.rect[2] + l + r, this.rect[3] + t + b];
      for (const rect of rects) { rect[0] -= l; rect[1] -= t; rect[2] += l + r; rect[3] += t + b; }
    }
    const fieldKeys = new Set<object>(), layerKeys = new Set<object>();
    this.nearest = null; this.owners = null; this.edgeBind = null; this.computeBind = null;
    if (style && !this.single) {
      layerKeys.add(this.nearestKey);
      this.nearest = this.engine.target(this.nearestKey, this.size[0] + 2 * margin, this.size[1] + 2 * margin, ["rgba16float", "rgba8unorm", "depth16unorm"], "surface nearest outline", true);
    }
    if (this.computed) {
      layerKeys.add(this.ownersKey);
      this.owners = this.engine.target(this.ownersKey, Math.ceil((this.size[0] + 2 * margin) / 2), this.size[1] + 2 * margin, ["r32uint"], "surface edge ownership", false, true);
    }
    const source = (texture: Data3DTexture | DataTexture, name: string) => {
      const image = texture.image as { width: number; height: number; depth?: number; data: Uint8Array<ArrayBuffer> | Float32Array<ArrayBuffer> };
      const key = image.depth === undefined ? texture : image.data;
      fieldKeys.add(key);
      return { key, data: image.data, format:image.data instanceof Float32Array?"r32float" as const:"rgba8unorm" as const, size: [image.width, image.height, image.depth ?? 1] as const, volume: image.depth !== undefined, version: texture.version, name };
    };
    const field = (texture: Data3DTexture | DataTexture, name: string) => this.engine.field(source(texture, name));
    const levelOf = (texture: Data3DTexture, name: string, level: number) => residentPyramid(this.engine, source(texture, name), name === "surface curve" ? "curve" : "region", fieldKeys, level);
    const common = (buffer: GPUBuffer) => [
      { binding: 0, resource: { buffer: this.ctx.frameBuffer } },
      { binding: 1, resource: { buffer: this.ctx.groupBuffer, size: GROUP_SIZE } },
      { binding: 2, resource: { buffer } },
    ];
    this.active = regions.map((item, i) => {
      let draw = this.draws.get(item.material);
      if (!draw) {
        const data = new Float32Array(UNIFORM_BYTES / 4);
        draw = { uniform: this.ctx.device.createBuffer({ label: "surface uniforms", size: UNIFORM_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }),
          data, producerKey: {}, compositeKey: {}, resolveKey: {}, marchKey: {} } as Draw;
        this.draws.set(item.material, draw);
      }
      draw.item = item; draw.offset = items.indexOf(item) * 256; draw.rect = rects[i];
      const layerKey = this.single ? item.material : this.scratchKey;
      layerKeys.add(layerKey);
      draw.target = !style && this.single && htmlBoot("__CAVITAS_SURFACE_DIRECT__") === true ? null
        : this.engine.layer(layerKey, Math.ceil((this.size[0]+2*margin)/scale),Math.ceil((this.size[1]+2*margin)/scale),Boolean(style) || this.halved);
      const u = item.material.uniforms;
      const detail = regionDetail(item.material, item.modelView, view.projection, view.width, view.height, view.finestFields || Boolean(view.tile));
      if (draw.target) this.layerWidth = draw.target.width;
      this.data(item, view, draw.rect, draw.data);
      draw.data.set([...detail.a[detail.ai].size].reverse(), 48);
      draw.data.set([...detail.b[detail.bi].size].reverse(), 52);
      draw.data[66] = detail.step;
      draw.data[55] = detail.stride;
      const mix = u.regionMix.value as number;
      const constants = { CHANNELS: +(u.regionInvert.value > 0.5), HOLES: +!!u.regionHoles.value };
      // A halved layer always keeps region numbers: two touching regions are told apart even with no outline.
      const labelled = Boolean(style) || this.halved;
      const key = `${constants.CHANNELS}/${constants.HOLES}/${+labelled}`;
      let program = this.programs.get(key);
      if (!program) { program = { code: REGION_PRODUCER, layout: this.marchLayout, labels: labelled, constants }; this.programs.set(key, program); }
      draw.program = program;
      const moved = u.regionWarp.value as Data3DTexture, image = moved.image as { data: Uint8Array<ArrayBuffer>; width: number; height: number; depth: number };
      fieldKeys.add(moved);
      const warp = this.engine.field({ key: moved, data: image.data, format: "rgba8unorm", size: [image.width, image.height, image.depth], volume: true, live: true, version: moved.version, name: "surface warp" });
      // A played frame's four are in one texture; the solid around the regions is one body, so of the two either side of a step nothing is read there.
      const curved = u.regionCurved.value > 0.5, plain = curved && constants.CHANNELS > 0;
      const curve = curved ? levelOf(u.regionCurve.value, "surface curve", detail.ai) : null;
      const a = plain ? curve! : levelOf(u.regionFieldA.value, "surface fields", detail.ai), b = plain ? curve! : levelOf(u.regionFieldB.value, "surface fields", detail.bi);
      const baked = this.bake.of(item.material, { kind: curved ? "step" : mix > 0 && mix < 1 ? "mixed" : "one", first: curve ?? (mix >= 1 ? b : a), second: b,
        weights: u.regionWeights.value, mixing: mix, warp: warp.view, warpVersion: moved.version, moveScale: u.regionWarpScale.value, toFrac: u.toFrac.value, channels: constants.CHANNELS > 0 });
      draw.data.set([baked.size[2], baked.size[1], baked.size[0], baked.steepest], 56);
      this.ctx.device.queue.writeBuffer(draw.uniform, 0, draw.data);
      const palette = field(u.regionPalette.value, "surface palette"), opacities = field(u.regionOpacity.value, "surface cell opacities");
      draw.producer = this.engine.bind(draw.producerKey, this.marchLayout, [...common(draw.uniform),
        ...[a.view, b.view, baked.field, palette.view].map((resource, n) => ({ binding: 3 + n, resource })),
        { binding: 7, resource: this.engine.sampler }, { binding: 8, resource: baked.cubes }, { binding: 9, resource: baked.walls },
        { binding: 13, resource: opacities.view }, { binding: 14, resource: warp.view },
      ]);
      const resolving = this.halved && draw.target ? this.resolver.bindings(draw.target, this.labelView,
        (layout, entries, which) => this.engine.bind(which === "marching" ? draw!.marchKey : draw!.resolveKey, layout, entries)) : null;
      draw.resolve = resolving?.resolve ?? null;
      draw.marching = resolving?.marching ?? null;
      if (draw.target) draw.composite = this.engine.bind(draw.compositeKey, this.compositeLayout, [...common(draw.uniform),
        { binding: 3, resource: draw.target!.views[1] }, { binding: 4, resource: draw.target!.views[2] ?? this.labelView },
        { binding: 5, resource: draw.target.views[0] }, { binding: 6, resource: palette.view },
        { binding: 8, resource: this.owners?.views[0] ?? this.ownerView }, {binding:13,resource:opacities.view},
        ...this.marchReads(),
      ]);
      return draw;
    });
    if (this.outlined) {
      const draw = this.draws.get(this.outlined.material)!;
      this.ctx.device.queue.writeBuffer(this.edgeUniform, 0, this.data(this.outlined, view, this.rect, this.edgeData));
      this.edgeBind = this.single ? draw.composite : this.engine.bind(this.edgeKey, this.edgeLayout, [...common(this.edgeUniform),
        { binding: 3, resource: this.nearest!.views[0] }, { binding: 4, resource: this.nearest!.views[1] }]);
      if (this.computed) {
        this.computePipeline ??= this.ctx.device.createComputePipeline({ layout: this.ctx.device.createPipelineLayout({ bindGroupLayouts: [this.computeLayout] }),
          compute: { module: this.ctx.device.createShaderModule({ code: REGION_EDGE_COMPUTE }), entryPoint: "computeEdge" } });
        this.computeBind = this.engine.bind(this.computeKey, this.computeLayout, [...common(this.edgeUniform),
          { binding: 3, resource: draw.target!.views[1] }, { binding: 4, resource: draw.target!.views[2] },
          { binding: 7, resource: this.owners!.views[0] }, ...this.marchReads(),
          { binding: 11, resource: { buffer: this.resolver.reads(this.halved).tiles } }]);
      }
    }
    this.engine.retain(fieldKeys, layerKeys);
    this.ctx.uploaded += this.engine.uploaded; this.engine.uploaded = 0;
  }

  surface(encoder: GPUCommandEncoder): boolean {
    this.bake.encode(encoder, this.ctx.stampsFor("region-bake"));
    if (this.streamed) return false;
    const stamps = this.ctx.stampsFor("region-surface");
    const scale = this.halved ? 2 : 1;
    this.active.forEach((draw, i) => { if (draw.target) this.engine.build(encoder, draw.program, draw.target,
      draw.producer, draw.offset, Math.ceil(draw.rect[2] / scale), Math.ceil(draw.rect[3] / scale), stamps ? { querySet: stamps.querySet,
        ...(i === 0 ? { beginningOfPassWriteIndex: stamps.beginningOfPassWriteIndex } : {}),
        ...(i === this.active.length - 1 && !this.nearest ? { endOfPassWriteIndex: stamps.endOfPassWriteIndex } : {}),
      } : undefined); });
    const marched = this.halved ? this.active[0] : undefined;
    if (marched?.marching && marched.resolve) this.resolver.encode(encoder, this.resolved(marched.program), { producer: marched.producer, offset: marched.offset,
      width: Math.ceil(marched.rect[2] / 2), height: Math.ceil(marched.rect[3] / 2), marching: marched.marching, resolve: marched.resolve }, this.ctx.stampsFor("region-march"));
    if (this.computeBind) {
      const pass = encoder.beginComputePass({ label: "surface tile edges", timestampWrites: this.ctx.stampsFor("region-edge-compute") });
      pass.setPipeline(this.computePipeline!); pass.setBindGroup(0, this.computeBind, [this.active[0].offset]);
      pass.dispatchWorkgroups(Math.ceil(this.rect[2] / 16), Math.ceil(this.rect[3] / 16)); pass.end();
    }
    return this.active.some(draw=>draw.target);
  }

  /** Repeated cells reuse one hit scratch. Caller consumes fill between buildCell and gatherCell. */
  buildCell(encoder: GPUCommandEncoder, item: Item, first: boolean, last = false): void {
    const draw = this.draws.get(item.material)!;
    const stamps = first || last ? this.ctx.stampsFor("region-surface") : undefined;
    this.engine.build(encoder, draw.program, draw.target!, draw.producer, draw.offset, draw.rect[2], draw.rect[3],
      stamps ? { querySet: stamps.querySet, ...(first ? {beginningOfPassWriteIndex: stamps.beginningOfPassWriteIndex}:{}),
        ...(!this.nearest && last ? {endOfPassWriteIndex: stamps.endOfPassWriteIndex}:{}) } : undefined);
  }
  gatherCell(encoder: GPUCommandEncoder, item: Item, first: boolean, last: boolean): void {
    if(!this.nearest)return;
    const draw = this.draws.get(item.material)!;
    const stamps = last ? this.ctx.stampsFor("region-surface") : undefined;
    const pass = encoder.beginRenderPass({ label: "surface nearest gather",
      colorAttachments: this.nearest!.attachments.map(a => ({ ...a, loadOp: first ? "clear" : "load" })),
      depthStencilAttachment: { ...this.nearest!.depth!, depthLoadOp: first ? "clear" : "load", depthStoreOp: "store" },
      timestampWrites: stamps ? { querySet: stamps.querySet, endOfPassWriteIndex: stamps.endOfPassWriteIndex } : undefined });
    pass.setPipeline(this.pipeline("gather")); pass.setScissorRect(0, 0, this.rect[2], this.rect[3]);
    pass.setBindGroup(0, draw.composite, [draw.offset]); pass.draw(3); pass.end();
  }

  fill(pass: GPURenderPassEncoder, item: Item): void {
    const draw = this.draws.get(item.material)!;
    // Producer crops can extend past a tile; the scene's scissor cannot.
    const [w, h] = this.size;
    const x = Math.max(0, draw.rect[0]), y = Math.max(0, draw.rect[1]);
    const width = Math.min(w, draw.rect[0] + draw.rect[2]) - x, height = Math.min(h, draw.rect[1] + draw.rect[3]) - y;
    if (width <= 0 || height <= 0) return;
    pass.setScissorRect(x, y, width, height);
    if (draw.resolve) {
      pass.setPipeline(this.resolver.fillPipeline(this.resolved(draw.program), this.ctx.format, this.depthFormat, this.ctx.samples)); pass.setBindGroup(0, draw.producer, [draw.offset]); pass.setBindGroup(1, draw.resolve); pass.draw(3);
    } else if (draw.target) {
      pass.setPipeline(this.pipeline("fill")); pass.setBindGroup(0, draw.composite, [draw.offset]); pass.draw(3);
    } else this.engine.draw(pass, draw.program, draw.producer, draw.offset, this.ctx.format, this.depthFormat, this.ctx.samples);
  }
  edge(pass: GPURenderPassEncoder): void {
    if (!this.edgeBind) return;
    const draw = this.draws.get(this.outlined!.material)!;
    if (this.edgeRect[2] <= 0 || this.edgeRect[3] <= 0) return;
    pass.setScissorRect(...this.edgeRect); pass.setPipeline(this.pipeline("edge")); pass.setBindGroup(0, this.edgeBind, [draw.offset]); pass.draw(3);
  }
  /** The layers of the last frame given back; the next makes them again. */
  rest(): void { this.engine.resize(); this.resolver.rest(); }
  held(): Record<string, number> {
    return { ...this.engine.held(), "surface bake": this.bake.bytes(), "surface march": this.resolver.held(), "surface uniforms": (this.draws.size + 1) * UNIFORM_BYTES, "surface placeholders": 6 }; }
  /** Whether the last frame made a field anew. */
  get bakes(): boolean { return this.bake.ran; }
  get computesEdges(): boolean { return this.computed; }
  get marches(): boolean { return this.halved && Boolean(this.active[0]?.resolve); }
  get hasOutline(): boolean { return Boolean(this.outlined); }
  get streamed(): boolean { return this.active.length>1; }
  dispose(): void {
    this.engine.dispose(); this.bake.dispose(); this.draws.forEach(draw => draw.uniform.destroy());
    this.edgeUniform.destroy(); this.emptyLabels.destroy(); this.emptyEdges.destroy(); this.resolver.dispose();
  }
}
