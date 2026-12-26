import { drawnSize, type DrawerContext, type FrameView, type Item } from "./drawer-context";
import { htmlBoot } from "../../state/html-boot";

/**
 * How a WebGPU frame reaches the canvas without the canvas or the targets being made again at every step of the
 * frame-cost governor (`spec/rendering/md60.md`). The canvas keeps the WebGL canvas's size. A frame drawn smaller is
 * drawn into the top-left rectangle of targets of that size (every pass sets its viewport to the drawn size,
 * `gpu/drawer-encode.ts`), into a stage texture, and stretched over the canvas by one linear-filtered triangle, as the
 * browser stretched the smaller canvas before. A frame whose passes size textures of their own from the drawn size
 * (density, regions, the far volume, a points scene, splats) keeps targets at its drawn size, as before; only the
 * canvas stays. This is the project's own construction; drawing into a viewport of fixed render targets is the usual
 * form of dynamic resolution scaling.
 */

/** The stretch of the stage's drawn rectangle over the whole output. */
const UPSCALE = /* wgsl */ `
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var filtered: sampler;
// xy: the drawn rectangle's far corner in texture coordinates; zw: half a texel, kept inside so no clear colour bleeds in.
@group(0) @binding(2) var<uniform> span: vec4f;
struct Out { @builtin(position) at: vec4f, @location(0) uv: vec2f };
@vertex fn vertex(@builtin(vertex_index) index: u32) -> Out {
  let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  var out: Out;
  out.at = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  out.uv = vec2f(p.x, 1.0 - p.y) * span.xy;
  return out;
}
@fragment fn fragment(in: Out) -> @location(0) vec4f {
  return textureSampleLevel(source, filtered, clamp(in.uv, span.zw, span.xy - span.zw), 0.0);
}
`;

/** Kinds whose passes size textures of their own from the drawn size, so their frame keeps targets at it. */
const OWN_SIZED: ReadonlySet<Item["kind"]> = new Set(["density", "regions", "region-edge", "far-volume", "points"]);

/** Milliseconds the stage is kept after the last frame drawn smaller. */
const STAGE_IDLE_MS = 3000;

/** The size of the canvas a frame lands on: the WebGL canvas's (`FrameView.surface`), or a tile's own. */
export function surfaceOf(view: FrameView): [number, number] {
  return view.tile || !view.surface ? drawnSize(view) : [Math.max(view.surface.width, view.width), Math.max(view.surface.height, view.height)];
}

/** Whether a frame may be drawn into the drawn rectangle of targets as large as its canvas; one drawn only for its pipelines makes none so large. */
export function fixedTargetsFor(items: readonly Item[], view: FrameView, splatting: boolean): boolean {
  return !view.tile && !view.warming && !splatting && !items.some((item) => OWN_SIZED.has(item.kind) || Boolean(item.points));
}

export function drawerPresent(ctx: DrawerContext) {
  let stage: GPUTexture | null = null;
  let stageUsedAt = 0;
  let capacity: [number, number] | null = null;
  let pipeline: GPURenderPipeline | null = null;
  const sampler = ctx.device.createSampler({ magFilter: "linear", minFilter: "linear" });
  const span = ctx.blank(16, ctx.U.UNIFORM | ctx.U.COPY_DST);
  let spanFor = "";
  let alphaMode: GPUCanvasAlphaMode = "premultiplied";
  /** Frames presented since the canvas was last configured. */
  let presented = 0;

  /** The stage at `width` x `height`, made again only when that changes. */
  const stageFor = (width: number, height: number): GPUTexture => {
    let made = stage;
    if (!made || made.width !== width || made.height !== height) {
      made?.destroy();
      made = ctx.device.createTexture({ label: "governed frame", size: [width, height], format: ctx.format,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC }) as GPUTexture;
      stage = made;
    }
    stageUsedAt = performance.now();
    return made;
  };

  /** The stage given back once no frame drawn smaller has used it for `STAGE_IDLE_MS`. */
  const dropIdleStage = (): void => {
    if (!stage || performance.now() - stageUsedAt < STAGE_IDLE_MS) return;
    stage.destroy();
    stage = null;
  };

  /**
   * The canvas configured opaque while the frame's background is (every pass then leaves alpha 1, as each blend adds to
   * a destination alpha of 1), so the compositor need not blend it over the page; premultiplied otherwise. Configured
   * again only when that changes.
   * @param view the frame about to be drawn
   */
  const configureAlpha = (view: FrameView): void => {
    const mode: GPUCanvasAlphaMode = view.background[3] >= 1 && htmlBoot("__CAVITAS_OPAQUE_CANVAS__") !== false ? "opaque" : "premultiplied";
    if (mode === alphaMode) return;
    alphaMode = mode;
    ctx.context.configure({ device: ctx.device, format: ctx.format, alphaMode: mode });
  };

  /** Stretch the `drawn` rectangle of `source` over the whole of `target`. */
  const upscale = (encoder: GPUCommandEncoder, source: GPUTexture, drawn: [number, number], target: GPUTextureView): void => {
    let made = pipeline;
    if (!made) {
      const module = ctx.device.createShaderModule({ code: UPSCALE });
      made = ctx.device.createRenderPipeline({ layout: "auto", primitive: { topology: "triangle-list" }, vertex: { module, entryPoint: "vertex" },
        fragment: { module, entryPoint: "fragment", targets: [{ format: ctx.format }] } }) as GPURenderPipeline;
      pipeline = made;
    }
    const key = `${drawn} ${source.width} ${source.height}`;
    if (key !== spanFor) {
      spanFor = key;
      ctx.device.queue.writeBuffer(span, 0, new Float32Array([drawn[0] / source.width, drawn[1] / source.height, 0.5 / source.width, 0.5 / source.height]));
    }
    const pass = encoder.beginRenderPass({ label: "governed frame upscale", colorAttachments: [{ view: target, loadOp: "clear", storeOp: "store",
      clearValue: { r: 0, g: 0, b: 0, a: 0 } }], timestampWrites: ctx.stampsFor("present") as GPURenderPassTimestampWrites | undefined });
    pass.setPipeline(made);
    pass.setBindGroup(0, ctx.bindCache.groupOf(made.getBindGroupLayout(0), [ctx.bindCache.viewOf(source), sampler, span]));
    pass.draw(3);
    pass.end();
  };

  /**
   * Encode the frame `items`, `view` onto the canvas: straight into it at full size, else into the stage and stretched.
   * The canvas is sized to `surfaceOf(view)` only when that changes.
   */
  const presentFrame = (items: readonly Item[], view: FrameView, whole: boolean, encoder: GPUCommandEncoder): void => {
    const [width, height] = surfaceOf(view);
    if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
      ctx.canvas.width = width;
      ctx.canvas.height = height;
    }
    configureAlpha(view);
    const drawn = drawnSize(view);
    capacity = fixedTargetsFor(items, view, Boolean(ctx.splatter)) ? [width, height] : drawn;
    presented += 1;
    const output = ctx.context.getCurrentTexture().createView();
    if (drawn[0] === width && drawn[1] === height) {
      dropIdleStage();
      ctx.encode(items, view, output, whole, encoder);
      return;
    }
    const source = stageFor(capacity[0], capacity[1]);
    if (view.warming) stageUsedAt = -Infinity;
    ctx.encode(items, view, ctx.bindCache.viewOf(source), whole, encoder);
    upscale(encoder, source, drawn, output);
    ctx.lastRan.push("present");
  };

  /** Encode the last frame again into `target`, a texture of its drawn size, with the targets the frame was drawn with. */
  const encodeTo = (items: readonly Item[], view: FrameView, target: GPUTexture, whole: boolean, encoder: GPUCommandEncoder): void => {
    const drawn = drawnSize(view);
    const held = capacity ?? drawn;
    if (held[0] === drawn[0] && held[1] === drawn[1]) {
      ctx.encode(items, view, target.createView(), whole, encoder, true);
      return;
    }
    const source = stageFor(held[0], held[1]);
    ctx.encode(items, view, ctx.bindCache.viewOf(source), whole, encoder, true);
    encoder.copyTextureToTexture({ texture: source }, { texture: target }, [drawn[0], drawn[1]]);
  };

  /**
   * The canvas's spare textures given back: a burst of frames leaves the browser holding several, each as large as the
   * canvas, for as long as the canvas is configured, and a picture at rest needs one. The canvas is configured anew, which
   * empties it, and `draw` presents the same frame again in the same task.
   */
  const trimCanvas = (draw: () => void): void => {
    if (presented <= 2) return;
    ctx.context.configure({ device: ctx.device, format: ctx.format, alphaMode });
    presented = 0;
    draw();
  };

  /** The stage given back; a frame drawn smaller makes it again. */
  const restStage = (): void => {
    stage?.destroy();
    stage = null;
  };

  return {
    trimCanvas: { enumerable: true, get: () => trimCanvas },
    restStage: { enumerable: true, get: () => restStage },
    frameCapacity: { enumerable: true, get: () => capacity },
    stageBytes: { enumerable: true, get: () => (stage ? stage.width * stage.height * 4 : 0) },
    presentFrame: { enumerable: true, get: () => presentFrame },
    encodeTo: { enumerable: true, get: () => encodeTo },
    dropStage: { enumerable: true, get: () => () => { stage?.destroy(); stage = null; span.destroy(); } },
  };
}
