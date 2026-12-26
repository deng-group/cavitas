/**
 * A layer's pieces through WebGPU (`gpu/shader-pieces.ts`), from the uniforms of the material WebGL draws them with
 * (`gl/pieces.ts`): the same rows mirrored once, and a small buffer written only when one of its numbers changes.
 */
import type { ShaderMaterial, Texture } from "three";
import type { PieceKind } from "../../engine/layers/rows";
import { pixelsAt, stripAt, STRIP_INDEX } from "../ribbon-strip";
import { PIECE_FLOATS, PIECE_LAYOUT, pieceShader } from "./shader-pieces";
import type { DrawerContext, FrameView, Item, Uniforms } from "./drawer-context";
import type { Found } from "./scene-items";
import { nearness } from "../gl/ribbon";

const ROW_TEXTURES = ["instanceRows", "rowsTo", "rowsAhead", "colorStrip"];

/** Every texture an item of pieces reads or is about to: its rows, the next frames', its colours. */
export const pieceTextures = (item: Item): Texture[] =>
  item.kind !== "pieces" ? [] : ROW_TEXTURES.map((name) => item.material.uniforms[name]?.value as Texture | null).filter((texture): texture is Texture => Boolean(texture));

/** The `Piece` uniforms of `uniforms`, in the shader's own layout. */
export function pieceWords(uniforms: Uniforms, into = new Float32Array(PIECE_FLOATS)): Float32Array<ArrayBuffer> {
  let at = 0;
  for (const [name, floats] of PIECE_LAYOUT) {
    const { value } = uniforms[name] as { value: number | { toArray(): number[] } };
    if (floats === 12) (value as { toArray(): number[] }).toArray().forEach((number, index) => { into[at + index + Math.floor(index / 3)] = number; });
    else if (typeof value === "number") into[at] = value;
    else into.set((value as { toArray(): number[] }).toArray(), at);
    at += floats;
  }
  return into as Float32Array<ArrayBuffer>;
}

/** Made with the first piece a drawer meets, each shader with the first of its kind. */
export function piecesFor(ctx: DrawerContext) {
  const { device } = ctx;
  const read = { buffer: { type: "read-only-storage" as const } }, uniform = { buffer: { type: "uniform" as const } };
  const layout = ctx.layoutOf([[ctx.VF, uniform], [ctx.VF, ctx.grouped], [ctx.V, read], [ctx.V, read], [ctx.V, read], [ctx.V, read], [ctx.V, read], [ctx.V, read], [ctx.F, read], [ctx.VF, uniform]]);
  const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
  const modules = new Map<PieceKind, GPUShaderModule>();
  const pipelines = new Map<string, GPURenderPipeline>();
  const held = new Map<ShaderMaterial, { buffer: GPUBuffer; words: Float32Array<ArrayBuffer> }>();

  const pipelineFor = (material: ShaderMaterial, depthFormat: GPUTextureFormat): GPURenderPipeline => {
    const kind = material.userData.piece as PieceKind, { transparent, depthWrite, colorWrite } = material;
    const key = `${kind} ${depthFormat} ${ctx.samples} ${transparent} ${depthWrite} ${colorWrite}`;
    let made = pipelines.get(key);
    if (!made) {
      const module = modules.get(kind) ?? device.createShaderModule({ code: pieceShader(kind) }) as GPUShaderModule, face: GPUStencilFaceState = { compare: "always", failOp: "keep", depthFailOp: "keep", passOp: "keep" };
      modules.set(kind, module);
      made = device.createRenderPipeline({
        layout: pipelineLayout,
        vertex: { module, entryPoint: "pieceVertex" },
        fragment: { module, entryPoint: "pieceFragment", targets: [{ format: ctx.format, writeMask: colorWrite ? GPUColorWrite.ALL : 0,
          blend: transparent && colorWrite ? {
            color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha", operation: "add" },
            alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha", operation: "add" },
          } : undefined }] },
        primitive: { topology: kind === "ribbon" ? "triangle-list" : "triangle-strip" },
        depthStencil: { format: depthFormat, depthWriteEnabled: depthWrite, depthCompare: "less-equal",
          ...(depthFormat === ctx.STENCILLED ? { stencilFront: face, stencilBack: face, stencilReadMask: 0, stencilWriteMask: 0 } : {}) },
        multisample: { count: ctx.samples },
      });
      pipelines.set(key, made!);
    }
    return made!;
  };
  const uniformsOf = (item: Item): GPUBuffer => {
    const words = pieceWords(item.material.uniforms as Uniforms);
    let own = held.get(item.material);
    if (!own) held.set(item.material, own = { buffer: device.createBuffer({ size: PIECE_FLOATS * 4, usage: ctx.U.UNIFORM | ctx.U.COPY_DST }), words: new Float32Array(PIECE_FLOATS).fill(NaN) });
    if (words.some((word, at) => word !== own.words[at])) { device.queue.writeBuffer(own.buffer, 0, words); own.words = words; }
    return own.buffer;
  };
  let strip: GPUBuffer | null = null;
  const stripOf = (): GPUBuffer => {
    if (!strip) device.queue.writeBuffer(strip = device.createBuffer({ size: STRIP_INDEX.byteLength + 3 & ~3, usage: GPUBufferUsage.INDEX | ctx.U.COPY_DST }) as GPUBuffer, 0, STRIP_INDEX);
    return strip;
  };
  return {
    layout,
    /** The pieces of `item`, as many corners as its kind takes; a ribbon's by how large it is in `view`. */
    drawPieces(into: GPURenderPassEncoder, item: Item, view: FrameView): void {
      const { piece } = item.material.userData;
      if (piece !== "ribbon") { into.draw(piece === "triangle" ? 3 : 4, item.count); return; }
      const { start, count } = stripAt(pixelsAt(view.projection, view.height, nearness((item as Found).mesh, item.modelView)), item.count);
      into.setIndexBuffer(stripOf(), "uint16");
      into.drawIndexed(count, item.count, start);
    },
    /** The buffers an item of pieces is drawn from, in the order of the shader's bindings. */
    buffersOf(item: Item): GPUBuffer[] {
      const { instanceRows, rowsTo, colorStrip } = item.material.uniforms;
      return [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(instanceRows.value), ...ctx.positionsOf(item), ctx.mirror(rowsTo.value), ctx.mirror(colorStrip.value), uniformsOf(item)];
    },
    draw(into: GPURenderPassEncoder, item: Item, offset: number, depthFormat: GPUTextureFormat, view: FrameView): void {
      into.setPipeline(pipelineFor(item.material, depthFormat));
      into.setBindGroup(0, ctx.bindings(layout, this.buffersOf(item)), [offset]);
      this.drawPieces(into, item, view);
    },
    /** Let go the uniforms of materials no item draws with. */
    keepOnly(items: readonly Item[]): void {
      if (!held.size) return;
      const drawn = new Set(items.map((item) => item.material));
      for (const [material, { buffer }] of held) if (!drawn.has(material)) { buffer.destroy(); held.delete(material); }
    },
    dispose(): void { for (const { buffer } of held.values()) buffer.destroy(); held.clear(); strip?.destroy(); strip = null; },
  };
}
export type Pieces = ReturnType<typeof piecesFor>;
