/**
 * The atoms' looks on one WebGPU device: a layer's values (`viewer/atom-values.ts`) sent plane by plane, worked out for every atom in one compute pass where they changed, and the shaders and pipelines that read them. Nothing here is made until a frame has values to draw.
 */
import { inverseOf } from "./row-store-encode";
import type { DataArrayTexture, DataTexture } from "three";
import { AtomValues, PLANE_WIDTH } from "../atom-values";
import { ATOM_LOOKS, LOOKS_GROUP, valued } from "./atom-looks-wgsl";
import type { DrawerContext, Item } from "./drawer-context";
import type { SiteLooks } from "../points/values";

export interface AtomLooks {
  /** Whether an item's rows are drawn as a layer's values say. */
  valued(item: Item): boolean;
  /** Whether an item is the second pass over a group's rows, for what light passes through. */
  seeThrough(item: Item): boolean;
  /** Moves with every change to what the atoms look like. */
  readonly version: number;
  /** Bring the looks up to the frame's values, in a pass of its own where they moved. */
  encode(encoder: GPUCommandEncoder, items: readonly Item[]): void;
  /** The looks themselves, a texel a site, for the points path; null for none. */
  readonly sites: SiteLooks | null;
  /** Let a pass's pipelines read the looks. */
  bind(pass: GPURenderPassEncoder | GPUComputePassEncoder): void;
  /** `code` made to read rows as the values draw them, and the layout of a pipeline over `layout` that runs it. */
  module(code: string, parted?: boolean): GPUShaderModule;
  layoutOver(layout: GPUBindGroupLayout): GPUPipelineLayout;
  compute(layout: GPUBindGroupLayout, code: string, entryPoint: string): GPUComputePipeline;
  /** The list that draws a second pass's rows in their own order where the row store keeps them in another; null elsewhere. */
  orderOf(item: Item): GPUBuffer | null;
  held(): number;
  dispose(): void;
}

function once<Key, Value>(made: Map<Key, Value>, key: Key, make: () => Value): Value {
  if (!made.has(key)) made.set(key, make());
  return made.get(key)!;
}

export function atomLooksFor(ctx: DrawerContext): AtomLooks {
  const { device } = ctx;
  const T = GPUTextureUsage;
  const modules = new Map<string, GPUShaderModule>(), layouts = new Map<GPUBindGroupLayout, GPUPipelineLayout>(), computes = new Map<string, GPUComputePipeline>();
  const orders = new WeakMap<Uint32Array, GPUBuffer>();
  let version = 0, orderBytes = 0;
  let stage: { layout: GPUBindGroupLayout; read: GPUBindGroupLayout; pipeline: GPUComputePipeline; uniforms: GPUBuffer; widened: GPUBuffer } | null = null;
  let card: { values: AtomValues; source: DataArrayTexture; codes: GPUTexture; looks: GPUTexture; written: number[]; version: number; group: GPUBindGroup } | null = null;

  const layoutOf = (entries: Omit<GPUBindGroupLayoutEntry, "binding">[]) => device.createBindGroupLayout({ entries: entries.map((entry, binding) => ({ binding, ...entry })) });
  const stageOf = () => {
    if (stage) return stage;
    const C = GPUShaderStage.COMPUTE, every = C | GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
    const layout = layoutOf([{ visibility: C, texture: { sampleType: "uint", viewDimension: "2d-array" } }, { visibility: C, buffer: { type: "read-only-storage" } },
      { visibility: C, texture: { sampleType: "float" } }, { visibility: C, buffer: { type: "uniform" } }, { visibility: C, storageTexture: { access: "write-only", format: "rgba32uint" } }]);
    const read = layoutOf([{ visibility: every, texture: { sampleType: "uint" } }, { visibility: every, buffer: { type: "uniform" } }]);
    const module = device.createShaderModule({ code: ATOM_LOOKS });
    return (stage = { layout, read, pipeline: device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module, entryPoint: "look" } }),
      uniforms: ctx.blank(16, ctx.U.UNIFORM | ctx.U.COPY_DST), widened: ctx.blank(16, ctx.U.UNIFORM | ctx.U.COPY_DST) });
  };

  const drop = (): void => {
    card?.codes.destroy();
    card?.looks.destroy();
    card = null;
  };
  /** The planes and looks of `values`, made again where its texture was. */
  const cardFor = (values: AtomValues) => {
    const source = values.uniforms.atomCodes.value;
    if (card?.source === source) return card;
    drop();
    const { width, height, depth } = source.image, { read, widened } = stageOf();
    const codes = device.createTexture({ size: [width, height, depth], format: "r16uint", usage: T.TEXTURE_BINDING | T.COPY_DST });
    const looks = device.createTexture({ size: [width, height], format: "rgba32uint", usage: T.TEXTURE_BINDING | T.STORAGE_BINDING });
    return (card = { values, source, codes, looks, written: [], version: -1,
      group: device.createBindGroup({ layout: read, entries: [{ binding: 0, resource: looks.createView() }, { binding: 1, resource: { buffer: widened } }] }) });
  };

  const encode = (encoder: GPUCommandEncoder, items: readonly Item[]): void => {
    const values = items.find((item) => item.material.userData.atomValues)?.material.userData.atomValues as AtomValues | undefined;
    if (!values) { drop(); return; }
    const { layout, pipeline, uniforms, widened } = stageOf(), on = cardFor(values);
    const { width, height } = on.source.image, texels = width * height, data = on.source.image.data as Uint16Array<ArrayBuffer>;
    values.written.forEach((count, plane) => {
      if (on.written[plane] === count) return;
      device.queue.writeTexture({ texture: on.codes, origin: [0, 0, plane] }, data.subarray(plane * texels, (plane + 1) * texels), { bytesPerRow: width * 2, rowsPerImage: height }, [width, height]);
      ctx.uploaded += texels * 2;
      on.written[plane] = count;
    });
    if (on.version === values.version) return;
    on.version = values.version;
    version += 1;
    const { valueEntries, valueStrips, valueCount, valuePhase } = values.uniforms;
    const numbers = new DataView(new ArrayBuffer(16));
    [valueCount.value, texels].forEach((value, at) => numbers.setUint32(4 * at, value, true));
    numbers.setFloat32(8, valuePhase.value, true);
    device.queue.writeBuffer(uniforms, 0, numbers.buffer);
    device.queue.writeBuffer(widened, 0, new Float32Array([values.reach.largest, 0, 0, 0]));
    const entries = ctx.mirror(valueEntries.value), strips = stripTexture(valueStrips.value);
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout, entries: [on.codes.createView({ dimension: "2d-array" }), { buffer: entries }, strips.createView(), { buffer: uniforms }, on.looks.createView()]
      .map((resource, binding) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(PLANE_WIDTH / LOOKS_GROUP, Math.ceil(height / LOOKS_GROUP));
    pass.end();
  };

  let strips: { source: DataTexture; texture: GPUTexture } | null = null;
  const stripTexture = (source: DataTexture): GPUTexture => {
    if (strips?.source === source) return strips.texture;
    strips?.texture.destroy();
    const { width, height, data } = source.image as { width: number; height: number; data: Uint8Array<ArrayBuffer> };
    const texture = device.createTexture({ size: [width, height], format: "rgba8unorm", usage: T.TEXTURE_BINDING | T.COPY_DST });
    device.queue.writeTexture({ texture }, data, { bytesPerRow: width * 4 }, [width, height]);
    strips = { source, texture };
    return texture;
  };

  const module = (code: string, parted = true): GPUShaderModule => once(modules, `${parted}${code}`, () => device.createShaderModule({ code: valued(code, parted) }));
  const layoutOver = (layout: GPUBindGroupLayout): GPUPipelineLayout => once(layouts, layout, () => device.createPipelineLayout({ bindGroupLayouts: [layout, stageOf().read] }));

  return {
    valued: (item) => Boolean(item.material.userData.atomValues),
    seeThrough: (item) => Boolean(item.material.userData.seeThrough),
    get version() { return version; },
    get sites() { return card && { texture: card.looks, version, reach: card.values.reach }; },
    encode,
    bind(pass) { if (card) pass.setBindGroup(1, card.group); },
    module,
    layoutOver,
    compute: (layout, code, entryPoint) => once(computes, `${entryPoint} ${code}`, () => device.createComputePipeline({ layout: layoutOver(layout), compute: { module: module(code), entryPoint } })),
    orderOf(item) {
      const order = item.material.userData.seeThrough && ctx.isEngine(item) ? ctx.rowStore.orderOf(item) : null;
      if (!order) return null;
      let made = orders.get(order);
      if (!made) { orders.set(order, (made = ctx.filled(inverseOf(order), ctx.U.STORAGE) as GPUBuffer)); orderBytes += made.size; }
      return made;
    },
    held: () => (card ? card.codes.width * card.codes.height * (2 * card.codes.depthOrArrayLayers + 16) : 0) + orderBytes,
    dispose() {
      drop();
      strips?.texture.destroy();
      stage?.uniforms.destroy();
      stage?.widened.destroy();
    },
  };
}
