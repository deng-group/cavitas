import { LEVELS } from "./shaders";
import type { DrawerContext, Targets } from "./drawer-context";

/**
 * The frame's colour, depth and depth pyramid, kept at a fixed size (`spec/rendering/md60.md`): a frame the governor
 * draws smaller is drawn into the top-left rectangle of the same targets (`gpu/drawer-present.ts`), so a step of the
 * governor rewrites the pyramid's level table and makes no texture. One set is kept a sample count, so a motion that
 * goes from four samples to one and back does not make them again; a set not drawn with for `IDLE_MS` is given back, so
 * a long motion does not hold the resting frame's 90 MB beside its own. A view at rest holds none (`gpu/drawer-rest.ts`).
 */

/** Milliseconds a target set of the other sample count is kept unused before it is given back. */
const IDLE_MS = 3000;

/**
 * The pyramid's levels over a drawn rectangle: level 0 is two pixels a side (`gpu/shader-cull.ts` PYRAMID), each
 * level above half the one below, up to one texel or `LEVELS`. Returns each level's size and the table the shaders
 * read (width, height, first texel, and the level count in the first row's last word).
 */
export function pyramidLevels(width: number, height: number, culling: boolean): { sizes: [number, number][]; table: Uint32Array; total: number } {
  const sizes: [number, number][] = [];
  const table = new Uint32Array(LEVELS * 4);
  let total = 0;
  for (let w = Math.ceil(width / 2), h = Math.ceil(height / 2); culling && sizes.length < LEVELS; w = Math.ceil(w / 2), h = Math.ceil(h / 2)) {
    table.set([w, h, total, 0], sizes.length * 4);
    sizes.push([w, h]);
    total += w * h;
    if (w === 1 && h === 1) break;
  }
  table[3] = sizes.length;
  return { sizes, table, total };
}

export function drawerTargets(ctx: DrawerContext) {
  const bySamples = new Map<number, Targets>();
  let targets: Targets | null = null;

  /** Give one target set's textures and buffers back. */
  const dropOne = (one: Targets): void => {
    one.colour.destroy();
    one.depth.destroy();
    one.parts?.destroy();
    for (const buffer of one.owned) buffer.destroy();
  };

  /** Give every target set back (the drawer disposed). */
  const dropTargets = (): void => {
    for (const one of bySamples.values()) dropOne(one);
    bySamples.clear();
    targets = null;
  };

  /**
   * The pyramid's bind groups, one a level, over `depth`: the multisampled layout at four samples, the one-sample
   * layout at one. Each level's index buffer is added to `owned`.
   */
  const stepsFor = (depth: GPUTexture, levels: GPUBuffer, pyramid: GPUBuffer, count: number, owned: GPUBuffer[]): GPUBindGroup[] =>
    Array.from({ length: count }, (_, at) => {
      const level = ctx.filled(new Uint32Array([at, 0, 0, 0]), ctx.U.UNIFORM);
      owned.push(level);
      return ctx.device.createBindGroup({ layout: ctx.samples === 1 ? ctx.pyramidLayoutSingle : ctx.pyramidLayout, entries: [
        { binding: 0, resource: { buffer: levels } },
        { binding: 1, resource: { buffer: pyramid } },
        { binding: 2, resource: { buffer: level } },
        { binding: 3, resource: depth.createView({ aspect: "depth-only" }) },
      ] });
    });

  /** A new target set at `width` x `height` and the current sample count, its pyramid sized for the whole of it. */
  const makeTargets = (width: number, height: number, depthFormat: GPUTextureFormat, culling: boolean, transient: boolean): Targets => {
    const { sizes, table, total } = pyramidLevels(width, height, culling);
    const depth = ctx.device.createTexture({ size: [width, height], sampleCount: ctx.samples, format: depthFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | (transient ? GPUTextureUsage.TRANSIENT_ATTACHMENT : GPUTextureUsage.TEXTURE_BINDING) });
    const pyramid = ctx.blank(Math.max(16, total * 4), ctx.U.STORAGE);
    const levels = ctx.filled(table, ctx.U.UNIFORM);
    const owned = [pyramid, levels];
    const steps = culling ? stepsFor(depth, levels, pyramid, sizes.length, owned) : [];
    const colour = ctx.device.createTexture({ size: [width, height], sampleCount: ctx.samples, format: ctx.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | (transient ? GPUTextureUsage.TRANSIENT_ATTACHMENT : 0) });
    return { samples: ctx.samples, width, height, drawnWidth: width, drawnHeight: height, usedAt: 0, depth, depthFormat, culling, transient,
      pyramid, levels, sizes, steps, owned, parts: null, colour };
  };

  /** Point the pyramid at the drawn rectangle: its level table rewritten only when the drawn size changes. */
  const fitLevels = (one: Targets, width: number, height: number): void => {
    if (one.drawnWidth === width && one.drawnHeight === height) return;
    const { sizes, table } = pyramidLevels(width, height, one.culling);
    one.sizes = sizes;
    one.drawnWidth = width;
    one.drawnHeight = height;
    if (one.culling) ctx.device.queue.writeBuffer(one.levels, 0, table);
  };

  /** Give back the target set of another sample count once it has not been drawn with for `IDLE_MS`. */
  const dropIdle = (now: number): void => {
    for (const [samples, one] of bySamples) {
      if (samples === ctx.samples || now - one.usedAt < IDLE_MS) continue;
      dropOne(one);
      bySamples.delete(samples);
    }
  };

  /**
   * The targets of a frame drawn at `drawn` into targets of `capacity` (the canvas's size where the frame may be drawn
   * into a rectangle of them, else `drawn`), at the current sample count. Made again only when the capacity, depth
   * format, culling or transient use changes; a change of the drawn size alone rewrites the pyramid's levels. Those of
   * a frame drawn only for its pipelines (`brief`) are given back by the next one.
   */
  const targetsFor = (capacity: readonly [number, number], drawn: readonly [number, number], depthFormat: GPUTextureFormat, culling: boolean,
    transient = false, brief = false): Targets => {
    transient &&= !culling && ctx.samples > 1 && typeof GPUTextureUsage.TRANSIENT_ATTACHMENT === "number";
    const [width, height] = capacity;
    let one = bySamples.get(ctx.samples);
    if (!one || one.width !== width || one.height !== height || one.depthFormat !== depthFormat || one.culling !== culling || one.transient !== transient) {
      if (one) dropOne(one);
      one = makeTargets(width, height, depthFormat, culling, transient);
      bySamples.set(ctx.samples, one);
    }
    fitLevels(one, drawn[0], drawn[1]);
    const now = performance.now();
    one.usedAt = brief ? -Infinity : now;
    dropIdle(now);
    targets = one;
    return one;
  };

  return {
    targets: { enumerable: true, get: () => targets, set: (value: DrawerContext["targets"]) => { targets = value; } },
    allTargets: { enumerable: true, get: () => [...bySamples.values()] },
    dropTargets: { enumerable: true, get: () => dropTargets },
    targetsFor: { enumerable: true, get: () => targetsFor },
  };
}
