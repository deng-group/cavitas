/**
 * The shared effects stage (`spec/rendering/md60.md`): after a frame's opaque items, before its translucent ones, the
 * outline and ambient occlusion are drawn from the one depth every opaque primitive wrote, in two passes whatever the
 * scene holds: occlusion at half resolution (compute, stamped `ao`), then one full-screen composite into the frame's
 * colour (stamped `effects`). The contour then costs no second draw of every row: before, the scene's contour was a
 * widened copy of every atom and bond, drawn unculled. Fog stays in each primitive's shading, where it costs nothing
 * measurable. The shaders are `gpu/shader-effects.ts`; what a frame applies is decided on the page
 * (`gpu/screen-effects-view.ts`).
 */
import type { DrawerContext, FrameView } from "./drawer-context";
import type { PassName } from "./pass-timing";
import { compositeShader, nearestShader, occludeShader } from "./shader-effects";
import { effectsBudgetOf, effectsWords } from "./screen-effects-view";
import { deviceKey, profileOf } from "../points/device-profile";

export interface EffectsStage {
  /**
   * End `open`, draw the frame's effects over its colour `target` from its `depth`, and return the pass `reopen` opens
   * for what follows.
   */
  apply(encoder: GPUCommandEncoder, open: GPURenderPassEncoder, view: FrameView, depth: GPUTexture, target: GPUTextureView,
    stampsFor: (name: PassName) => GPURenderPassTimestampWrites | undefined, reopen: () => GPURenderPassEncoder): GPURenderPassEncoder;
  /** Bytes the stage holds on the card. */
  held(): number;
  /** The buffers sized to the frame given back; the next frame with an effect makes them again. */
  rest(): void;
  dispose(): void;
}

/** The two passes' pipelines over one kind of depth. */
interface Pipelines { occlude: GPUComputePipeline; nearest: GPUComputePipeline; composite: GPURenderPipeline; occludeLayout: GPUBindGroupLayout; compositeLayout: GPUBindGroupLayout }

/** The stage of the drawer `ctx`; its pipelines are made the first time a frame of each sample count applies it. */
export function screenEffectsFor(ctx: DrawerContext): EffectsStage {
  const device = ctx.device as GPUDevice;
  const budget = effectsBudgetOf(profileOf(deviceKey(ctx.adapter?.info)));
  const uniforms = device.createBuffer({ size: 128, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const pipelines = new Map<number, Pipelines>();
  const depthViews = new WeakMap<GPUTexture, GPUTextureView>();
  let occlusion = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
  let nearest = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });

  /** The pipelines over a depth of `samples` samples, drawing into the frame's colour of as many. */
  const pipelinesFor = (samples: number): Pipelines => {
    let made = pipelines.get(samples);
    if (made) return made;
    const multisampled = samples > 1;
    const depthEntry = { texture: { sampleType: "depth" as const, multisampled } };
    const occludeLayout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.COMPUTE, ...depthEntry },
      { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } }] });
    const compositeLayout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
      { binding: 1, visibility: GPUShaderStage.FRAGMENT, ...depthEntry },
      { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
      { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } }] });
    const occludeModule = device.createShaderModule({ label: "effects occlusion", code: occludeShader(multisampled) });
    const compositeModule = device.createShaderModule({ label: "effects composite", code: compositeShader(multisampled) });
    const nearestModule = device.createShaderModule({ label: "effects nearest", code: nearestShader(multisampled) });
    const blend = { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" } as const;
    made = {
      occludeLayout, compositeLayout,
      occlude: device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [occludeLayout] }),
        compute: { module: occludeModule, entryPoint: "occlude" } }),
      nearest: device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [occludeLayout] }),
        compute: { module: nearestModule, entryPoint: "nearestBlocks" } }),
      composite: device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [compositeLayout] }),
        vertex: { module: compositeModule, entryPoint: "cover" }, primitive: { topology: "triangle-list" }, multisample: { count: samples },
        fragment: { module: compositeModule, entryPoint: "composite", targets: [{ format: ctx.format, blend: { color: blend, alpha: blend } }] } }),
    };
    pipelines.set(samples, made);
    return made;
  };

  /** The depth-only view of `depth`, made once. */
  const depthViewOf = (depth: GPUTexture): GPUTextureView => {
    let made = depthViews.get(depth);
    if (!made) depthViews.set(depth, (made = depth.createView({ aspect: "depth-only" })));
    return made;
  };

  /** The half-resolution occlusion buffer, grown to hold `width` x `height` drawn pixels. */
  const occlusionFor = (width: number, height: number): GPUBuffer => {
    const bytes = Math.ceil(width / 2) * Math.ceil(height / 2) * 4;
    if (occlusion.size < bytes) {
      occlusion.destroy();
      occlusion = device.createBuffer({ label: "effects occlusion", size: bytes, usage: GPUBufferUsage.STORAGE });
    }
    return occlusion;
  };

  /** The nearest-depth blocks' buffer, grown to hold the 8 x 8 blocks of `width` x `height` drawn pixels. */
  const nearestFor = (width: number, height: number): GPUBuffer => {
    const bytes = Math.ceil(width / 8) * Math.ceil(height / 8) * 4;
    if (nearest.size < bytes) {
      nearest.destroy();
      nearest = device.createBuffer({ label: "effects nearest", size: bytes, usage: GPUBufferUsage.STORAGE });
    }
    return nearest;
  };

  /** The nearest depth of each 8 x 8 block, for the outline's early exit: one invocation a block, in `pass`. */
  const nearestBlocks = (pass: GPUComputePassEncoder, made: Pipelines, depth: GPUTextureView, drawn: readonly [number, number]): void => {
    pass.setPipeline(made.nearest);
    pass.setBindGroup(0, ctx.bindCache.groupOf(made.occludeLayout, [uniforms, depth, nearestFor(drawn[0], drawn[1])]));
    pass.dispatchWorkgroups(Math.ceil(drawn[0] / 64), Math.ceil(drawn[1] / 64));
  };

  /** The occlusion pass over the drawn rectangle: one invocation a half-resolution pixel. */
  const occlude = (encoder: GPUCommandEncoder, made: Pipelines, depth: GPUTextureView, drawn: readonly [number, number],
    stamps: GPUComputePassTimestampWrites | undefined, occluded: boolean, outlined: boolean): void => {
    const pass = encoder.beginComputePass({ label: "effects occlusion", timestampWrites: stamps });
    if (outlined) nearestBlocks(pass, made, depth, drawn);
    if (occluded) {
      pass.setPipeline(made.occlude);
      pass.setBindGroup(0, ctx.bindCache.groupOf(made.occludeLayout, [uniforms, depth, occlusionFor(drawn[0], drawn[1])]));
      pass.dispatchWorkgroups(Math.ceil(drawn[0] / 16), Math.ceil(drawn[1] / 16));
    }
    pass.end();
  };

  /** The composite over the drawn rectangle of `target`, which is kept for the passes after it. */
  const composite = (encoder: GPUCommandEncoder, made: Pipelines, depth: GPUTextureView, target: GPUTextureView,
    drawn: readonly [number, number], stamps: GPURenderPassTimestampWrites | undefined): void => {
    const pass = encoder.beginRenderPass({ label: "effects composite", timestampWrites: stamps,
      colorAttachments: [{ view: target, loadOp: "load", storeOp: "store" }] });
    pass.setViewport(0, 0, drawn[0], drawn[1], 0, 1);
    pass.setPipeline(made.composite);
    pass.setBindGroup(0, ctx.bindCache.groupOf(made.compositeLayout, [uniforms, depth, occlusionFor(drawn[0], drawn[1]), nearestFor(drawn[0], drawn[1])]));
    pass.draw(3);
    pass.end();
  };

  return {
    apply(encoder, open, view, depth, target, stampsFor, reopen) {
      open.end();
      const effects = view.effects;
      if (!effects) return reopen();
      const drawn: [number, number] = view.tile ? [view.tile.width, view.tile.height] : [view.width, view.height];
      const words = effectsWords(view, effects, drawn, budget);
      device.queue.writeBuffer(uniforms, 0, words);
      const made = pipelinesFor(ctx.samples);
      const depthView = depthViewOf(depth);
      // One compute pass makes the occlusion (stamped `ao`) and, for an outline (word 19, its width), the nearest-depth blocks.
      const outlined = words[19] > 0;
      const stamps = effects.ambientOcclusion ? stampsFor("ao") as GPUComputePassTimestampWrites | undefined : undefined;
      if (effects.ambientOcclusion || outlined) occlude(encoder, made, depthView, drawn, stamps, Boolean(effects.ambientOcclusion), outlined);
      composite(encoder, made, depthView, target, drawn, stampsFor("effects"));
      return reopen();
    },
    held: () => occlusion.size + nearest.size + uniforms.size,
    rest() {
      occlusion.destroy();
      nearest.destroy();
      occlusion = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
      nearest = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE });
    },
    dispose() {
      occlusion.destroy();
      nearest.destroy();
      uniforms.destroy();
    },
  };
}
