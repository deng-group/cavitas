/**
 * `gl/number-pass.ts` through WebGPU: the last frame's atoms, sticks, solid surfaces and pieces drawn again into one
 * pixel, each fragment writing which item it is of, its number, its lattice shift and its depth. The shaders are the
 * drawing ones with those outputs added, so what is found is what is seen.
 */
import { overhangs, viewportOf } from "./tile-viewport";
import type { PieceKind } from "../../engine/layers/rows";
import type { Mat3 } from "../../types";
import { IMAGE_MIDDLE, numberKind } from "../gl/number-pass";
import type { Found } from "./scene-items";
import type { DrawerContext, FrameView, Item } from "./drawer-context";
import { piecesFor } from "./pieces";
import { pieceShader } from "./shader-pieces";
import { RIBBON_ROW_NUMBER } from "./shader-ribbon";
import { GROUP_BYTES, GROUP_SIZE, SURFACE, sphereShader, stickShader } from "./shaders";

const put = (source: string, found: string, instead: string): string => {
  if (!source.includes(found)) throw new Error(`number pass: a shader has no ${JSON.stringify(found)}`);
  return source.replace(found, () => instead);
};
const NUMBERS = /* wgsl */ `
struct Numbered { @location(0) numbers: vec4u, @builtin(frag_depth) depth: f32 };
fn numberedAs(number: vec2u, alpha: f32, depth: f32) -> Numbered {
  if (alpha <= 0.0) { discard; }
  return Numbered(vec4u(group.splatBase, number, bitcast<u32>(depth)), depth);
}
`;
const MEMBER = "\n  @location(12) @interpolate(flat) number: vec2u,";
/** Each drawing shader with a vertex that carries its row's number and a fragment that writes it. */
export function numberShader(kind: "atoms" | "bonds" | "surfaces" | PieceKind): string {
  if (kind === "atoms") {
    const code = put(put(sphereShader(false), "struct AtomOut {", `struct AtomOut {${MEMBER}`), "var out: AtomOut;", /* wgsl */ `var out: AtomOut;
  let numbered = atomTexel(rowOf(instance), 0u);
  let image = vec3u(clamp(vec3i(round(frame.farInverse * numbered.yzw)) + ${IMAGE_MIDDLE}, vec3i(0), vec3i(1023)));
  out.number = vec2u(u32(numbered.x + 0.5), image.x | (image.y << 10u) | (image.z << 20u));`);
    return `${code}${NUMBERS}@fragment fn numberFragment(in: AtomOut) -> Numbered { let lit = atomLit(in); return numberedAs(in.number, lit.color.a, lit.depth); }`;
  }
  if (kind === "bonds") return `${put(stickShader(false), "@fragment fn stickFragment(", "fn stickLit(")}${NUMBERS}
@fragment fn numberFragment(in: StickOut) -> Numbered { let lit = stickLit(in); return numberedAs(vec2u(0u), lit.color.a, lit.depth); }`;
  if (kind === "surfaces") return `${put(SURFACE, "@fragment fn surfaceFragment(in: SurfaceOut, @builtin(front_facing) front: bool)", "fn surfaceLit(in: SurfaceOut, front: bool)")}${NUMBERS}
@fragment fn numberFragment(in: SurfaceOut, @builtin(front_facing) front: bool) -> Numbered { let lit = surfaceLit(in, front); return numberedAs(vec2u(0u), lit.color.a, lit.depth); }`;
  const code = put(put(pieceShader(kind), "struct PieceOut {", `struct PieceOut {${MEMBER}`), "var out: PieceOut;",
    `var out: PieceOut;\n  out.number = vec2u(${kind === "ribbon" ? RIBBON_ROW_NUMBER : `u32(rows[row * 4u + ${kind === "triangle" ? 3 : 2}u].w + 0.5)`}, 0u);`);
  return `${code}${NUMBERS}@fragment fn numberFragment(in: PieceOut) -> Numbered { let lit = pieceLit(in); return numberedAs(in.number, lit.color.a, lit.depth); }`;
}

/** The item a pixel shows, its number, its packed shift and its depth as `depthOf` gives it. */
export interface NumberSeen { item: Item; number: number; image: number; depth: number }
export function numberPassFor(ctx: DrawerContext) {
  const { device } = ctx, pipelines = new Map<string, GPURenderPipeline>();
  const texture = (format: GPUTextureFormat, usage: number): GPUTexture => device.createTexture({ size: [1, 1], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | usage });
  const numbers = texture("rgba32uint", GPUTextureUsage.COPY_SRC), depths = texture("depth32float", 0);
  const kindOf = (item: Item) => (item.kind === "pieces" ? item.material.userData.piece as PieceKind : item.kind as "atoms" | "bonds" | "surfaces");
  const pipelineFor = (item: Item, layout: GPUBindGroupLayout): GPURenderPipeline => {
    const kind = kindOf(item), valued = ctx.looks.valued(item), key = `${kind} ${item.material.side} ${valued}`;
    let made = pipelines.get(key);
    if (!made) {
      const code = numberShader(kind), module = valued ? ctx.looks.module(code) : device.createShaderModule({ code });
      made = device.createRenderPipeline({
        layout: valued ? ctx.looks.layoutOver(layout) : device.createPipelineLayout({ bindGroupLayouts: [layout] }),
        vertex: { module, entryPoint: { atoms: "atomVertex", bonds: "stickVertex", surfaces: "surfaceVertex" }[kind as "atoms"] ?? "pieceVertex" },
        fragment: { module, entryPoint: "numberFragment", targets: [{ format: "rgba32uint" }] },
        primitive: kind === "surfaces" ? { topology: "triangle-list", cullMode: (["back", "front", "none"] as const)[item.material.side] } : { topology: kind === "ribbon" ? "triangle-list" : "triangle-strip" },
        depthStencil: { format: "depth32float", depthWriteEnabled: true, depthCompare: "less-equal" },
      }) as GPURenderPipeline;
      pipelines.set(key, made);
    }
    return made;
  };
  return {
    /** What `items`, as `view` drew them, show at pixel `x`, `y` of the picture. */
    async at(items: readonly Item[], view: FrameView, x: number, y: number, matrix: Mat3): Promise<NumberSeen | null> {
      const drawn = items.filter((item) => item.count > 0 && ["atoms", "bonds", "surfaces", "pieces"].includes(item.kind) && numberKind((item as Found).mesh));
      const owners = new Map(drawn.map((item, at) => [item, numberKind((item as Found).mesh) === "cover" ? 0 : at + 1]));
      ctx.prepareEngine(items);
      const pixel: FrameView = { ...view, share: 1, tile: { left: x, top: y, width: 1, height: 1 }, farLattice: matrix };
      ctx.writeUniforms(drawn, pixel, true, new Map(), undefined, owners);
      const encoder: GPUCommandEncoder = device.createCommandEncoder();
      ctx.looks.encode(encoder, items);
      ctx.encodeEngine(encoder);
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: numbers.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
        depthStencilAttachment: { view: depths.createView(), depthLoadOp: "clear", depthStoreOp: "discard", depthClearValue: 1 },
      });
      pass.setViewport(...viewportOf(pixel, overhangs(ctx, drawn, pixel)), 0, 1);
      ctx.looks.bind(pass);
      drawn.forEach((item, at) => {
        const offset = [at * GROUP_BYTES], positions = ctx.positionsOf(item);
        if (item.kind === "pieces") {
          const pieces = ctx.pieces ??= piecesFor(ctx);
          pass.setPipeline(pipelineFor(item, pieces.layout));
          pass.setBindGroup(0, ctx.bindings(pieces.layout, pieces.buffersOf(item)), offset);
          pieces.drawPieces(pass, item, view);
        } else if (item.kind === "surfaces") {
          pass.setPipeline(pipelineFor(item, ctx.surfaceLayout));
          pass.setBindGroup(0, ctx.bindings(ctx.surfaceLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.noList, ...positions, ctx.vertexBuffer(item)]), offset);
          ctx.hulls.draw(pass, item, undefined);
        } else {
          pass.setPipeline(pipelineFor(item, ctx.drawLayout));
          pass.setBindGroup(0, ctx.bindCache.groupOf(ctx.drawLayout, [ctx.frameBuffer, { buffer: ctx.groupBuffer, size: GROUP_SIZE }, ctx.rowsOf(item), ctx.noList, ctx.looks.orderOf(item) ?? ctx.noList,
            ctx.noList, ctx.bindCache.viewOf(ctx.noParts), ...positions]), offset);
          pass.draw(4, item.count);
        }
      });
      pass.end();
      const back: GPUBuffer = device.createBuffer({ size: 256, usage: ctx.U.MAP_READ | ctx.U.COPY_DST });
      encoder.copyTextureToBuffer({ texture: numbers }, { buffer: back, bytesPerRow: 256 }, [1, 1]);
      device.queue.submit([encoder.finish()]);
      await back.mapAsync(GPUMapMode.READ);
      const words = new Uint32Array(back.getMappedRange().slice(0, 16));
      back.destroy();
      return words[0] ? { item: drawn[words[0] - 1], number: words[1], image: words[2], depth: new Float32Array(words.buffer, 12, 1)[0] } : null;
    },
    dispose(): void { numbers.destroy(); depths.destroy(); },
  };
}
export type NumberPass = ReturnType<typeof numberPassFor>;
