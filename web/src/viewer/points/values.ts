/** A layer's values on the points path (`points/wgsl-values.ts`): each source's looks laid slot by slot where they changed, and what a pipeline that reads them is made with. Nothing here is made until a points scene has values to draw. */
import type { reachOf } from "../../engine/layers/atom-paint";
import { PLANE_WIDTH } from "../atom-values";
import { LOOKS_GROUP } from "../gpu/atom-looks-wgsl";
import type { PointsCard } from "./build";
import { SLOT_LOOKS } from "./wgsl-values";

/** The atoms' looks, a texel a site (`gpu/atom-looks.ts`), and how far they reach. */
export interface SiteLooks { readonly texture: GPUTexture; readonly version: number; readonly reach: ReturnType<typeof reachOf> }

export interface PointsValues {
  /** The bind group layout of the looks, group 1 of every pipeline that reads them. */
  readonly layout: GPUBindGroupLayout;
  module(code: string, valued: (code: string) => string): GPUShaderModule;
  /** `card`'s looks by slot, laid in a pass of their own where `looks` moved. */
  lay(encoder: GPUCommandEncoder, card: PointsCard, looks: SiteLooks): GPUBindGroup;
  readonly bytes: number;
  destroy(): void;
}

export function pointsValues(device: GPUDevice): PointsValues {
  const { COMPUTE, VERTEX, FRAGMENT } = GPUShaderStage, T = GPUTextureUsage, U = GPUBufferUsage;
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: COMPUTE | VERTEX | FRAGMENT, texture: { sampleType: "uint" } }, { binding: 1, visibility: VERTEX, buffer: { type: "read-only-storage" } }] });
  const laying = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: COMPUTE, texture: { sampleType: "uint" } }, { binding: 1, visibility: COMPUTE, buffer: { type: "read-only-storage" } },
    { binding: 2, visibility: COMPUTE, buffer: { type: "read-only-storage" } }, { binding: 3, visibility: COMPUTE, buffer: { type: "uniform" } }, { binding: 4, visibility: COMPUTE, storageTexture: { access: "write-only", format: "rgba32uint" } }] });
  const pipeline = device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [laying] }), compute: { module: device.createShaderModule({ code: SLOT_LOOKS }), entryPoint: "lay" } });
  const modules = new Map<string, GPUShaderModule>();
  let held: { card: PointsCard; slots: GPUTexture; extra: GPUBuffer; source: GPUBuffer; group: GPUBindGroup; of: GPUTexture | null; version: number } | null = null;

  const drop = (): void => {
    held?.slots.destroy();
    held?.extra.destroy();
    held?.source.destroy();
    held = null;
  };
  const heldFor = (card: PointsCard) => {
    if (held?.card === card) return held;
    drop();
    const { sites, points, extra: { sites: extraSites } } = card.source;
    const slots = device.createTexture({ size: [PLANE_WIDTH, Math.ceil(points / PLANE_WIDTH)], format: "rgba32uint", usage: T.TEXTURE_BINDING | T.STORAGE_BINDING });
    const extra = device.createBuffer({ size: Math.max(16, extraSites.byteLength), usage: U.STORAGE | U.COPY_DST });
    device.queue.writeBuffer(extra, 0, extraSites as Uint32Array<ArrayBuffer>);
    const source = device.createBuffer({ size: 16, usage: U.UNIFORM | U.COPY_DST });
    device.queue.writeBuffer(source, 0, new Uint32Array([sites, points, 0, 0]));
    const group = device.createBindGroup({ layout, entries: [{ binding: 0, resource: slots.createView() }, { binding: 1, resource: { buffer: card.slotOf } }] });
    return (held = { card, slots, extra, source, group, of: null, version: -1 });
  };

  return {
    layout,
    module(code, valued) {
      let made = modules.get(code);
      if (!made) modules.set(code, (made = device.createShaderModule({ code: valued(code) })));
      return made;
    },
    lay(encoder, card, looks) {
      const on = heldFor(card);
      if (on.of === looks.texture && on.version === looks.version) return on.group;
      on.of = looks.texture;
      on.version = looks.version;
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, device.createBindGroup({ layout: laying, entries: [looks.texture.createView(), { buffer: card.slotOf }, { buffer: on.extra }, { buffer: on.source }, on.slots.createView()]
        .map((resource, binding) => ({ binding, resource })) }));
      pass.dispatchWorkgroups(PLANE_WIDTH / LOOKS_GROUP, Math.ceil(on.slots.height / LOOKS_GROUP));
      pass.end();
      return on.group;
    },
    get bytes() { return held ? held.slots.width * held.slots.height * 16 + held.extra.size : 0; },
    destroy: drop,
  };
}
