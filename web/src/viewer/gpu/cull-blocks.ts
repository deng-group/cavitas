/**
 * Hierarchical culling of the engine's groups (`spec/rendering/md60.md`, "Hierarchical culling"; the shaders are
 * `gpu/shader-cull-blocks.ts`). Each position frame a group reads has its block boxes made once, when the frame is
 * first read or its contents change, and kept while frames read it; each drawn frame tests the blocks by those boxes
 * summed under the group's blend weights, lists the blocks that may show, and tests and scatters only their rows by
 * indirect dispatch. The per-row work of a frame so scales with the blocks that may show, not with every row.
 * `window.__CAVITAS_BLOCK_CULL__ = false`, read once at boot, keeps the single-phase test (`gpu/shader-cull-engine.ts`).
 */
import type { Texture } from "three";
import { htmlBoot } from "../../state/html-boot";
import { SLOTS, type DrawerContext, type Item, type Kept, type Uniforms } from "./drawer-context";
import { BLOCK, GROUP_SIZE } from "./shader-common";
import { BLOCK_ARGS, BLOCK_COMBINE, BLOCKS_A_GROUP, CULL_BLOCKS, QUARTERS } from "./shader-cull-blocks";
import { CULL_ENGINE } from "./shader-cull-engine";
import { tweenPairOf } from "./positions-stage";
import type { StagedMirror } from "./stage-upload";
import { recordWork } from "../../lib/probe";

/** Whether the engine's groups are culled block first. */
export const BLOCK_CULLED = htmlBoot("__CAVITAS_BLOCK_CULL__") !== false;

/**
 * Whether a staged frame's block boxes are made once all of it is on the card, ahead of its swap, so the present that
 * swaps it in finds them made; `window.__CAVITAS_BOXES_AHEAD__ = false` (boot) makes them on that present instead.
 */
export const BOXES_AHEAD = htmlBoot("__CAVITAS_BOXES_AHEAD__") !== false;

/** A frame's block boxes unread this long are given back. */
const UNUSED_MS = 3000;

/** One position frame's block boxes for one rows buffer: two vec4 a block quarter, and what they were made from. */
interface SlotBoxes { buffer: GPUBuffer; key: string; usedAt: number }

/**
 * A culled group's listing: the combine's uniforms (weights, blocks) and its boxes, the listed blocks after their tally
 * (four words), and the indirect arguments of the listed passes.
 */
export interface BlockListing { params: GPUBuffer; combined: GPUBuffer; listing: GPUBuffer; args: GPUBuffer; weights: string }

export interface BlockCuller {
  /**
   * Cull engine group `item` (rows `rows`, group window `offset`) block first into its kept lists' side `side`;
   * false where it cannot (a frame it reads is missing, or the switch is off), and the caller tests it row by row.
   */
  cull(pass: GPUComputePassEncoder, item: Item, rows: GPUBuffer, offset: number, kept: Kept, side: number, pyramid: GPUBuffer, levels: GPUBuffer): boolean;
  /** Bytes of block boxes held. */
  held(): number;
  dispose(): void;
}

/**
 * The weights a group's sites are blended with from its four frames, as `siteSample` reads them: a still frame [0, 1,
 * 0, 0], a tween [0, 1 - phase, phase, 0], a curve its weights; a frame not read weighs 0. Null for a group whose rows
 * read no frame.
 */
export function blendWeights(curved: number, phase: number, weights: readonly number[], read: readonly boolean[]): number[] | null {
  if (!read.some(Boolean)) return null;
  if (curved < 0.5) return phase === 0 ? [0, 1, 0, 0] : [0, 1 - phase, phase, 0];
  return [0, 1, 2, 3].map((slot) => (read[slot] ? weights[slot] ?? 0 : 0));
}

/** What a frame's block boxes are made from: its texture's identity and contents; a frame still being sent is made again each frame. */
export function slotKeyOf(texture: Texture, sending: boolean, frame: number): string {
  const written = (texture.userData.written as number | undefined) ?? 0;
  return sending ? `sending ${frame}` : `${texture.id}:${texture.version}:${written}`;
}

/**
 * The staged frame (`gpu/stage-upload.ts`) whose mirror holds all of it and that no slot has taken yet: sent under the
 * token it still carries, at its version, and not yet marked current by a swap (`takeStaged` sets `written`). Null if none.
 */
export function stagedWaiting(mirrored: ReadonlyMap<Texture, StagedMirror>): Texture | null {
  for (const [texture, held] of mirrored) {
    const written = (texture.userData.written as number | undefined) ?? 0;
    if (held.staged !== undefined && held.staged === texture.userData.stagedAs && held.version === texture.version && held.written !== written) return texture;
  }
  return null;
}

/** The key `slotKeyOf` gives a staged frame once its swap has counted one more write to it (`gl/positions.ts` `swapIn`). */
export function swappedKeyOf(texture: Texture): string {
  return `${texture.id}:${texture.version}:${((texture.userData.written as number | undefined) ?? 0) + 1}`;
}

/** The group's blend weights from its material, or null. */
function weightsOf(ctx: DrawerContext, item: Item): number[] | null {
  const u = item.material.uniforms as Uniforms;
  const weights = (u.weights?.value as { toArray?: () => number[] } | undefined)?.toArray?.() ?? [0, 0, 0, 0];
  return blendWeights((u.curved?.value as number | undefined) ?? 0, (u.phase?.value as number | undefined) ?? 0, weights, ctx.slotsRead(item));
}

/**
 * The block culler over `ctx`, its shaders in `module` (`CULL_ENGINE + CULL_BLOCKS`) and the engine's `scan`.
 * Usage: `culler.cull(...)` in the culling pass in place of the single-phase test.
 */
export async function blockCullerFor(ctx: DrawerContext, module: GPUShaderModule, scan: GPUComputePipeline): Promise<BlockCuller> {
  const { device } = ctx;
  const C = GPUShaderStage.COMPUTE;
  const entry = (binding: number, type: GPUBufferBindingType, hasDynamicOffset = false): GPUBindGroupLayoutEntry => ({ binding, visibility: C, buffer: { type, hasDynamicOffset } });
  const layoutOf = (entries: GPUBindGroupLayoutEntry[]) => device.createBindGroupLayout({ entries });
  // Within eight storage buffers a stage: the culling layout without the counts and stored bounds, with the combined boxes and the listing.
  const blockBindings = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12];
  const blockLayout = layoutOf([entry(0, "uniform"), entry(1, "uniform", true), entry(2, "read-only-storage"), entry(3, "read-only-storage"),
    entry(4, "read-only-storage"), entry(5, "storage"), entry(6, "storage"), entry(7, "storage"), entry(9, "uniform"), entry(10, "uniform"),
    entry(11, "read-only-storage"), entry(12, "storage")]);
  const slotBindings = [0, 1, 2, 3, 10, 14];
  const slotLayout = layoutOf([entry(0, "uniform"), entry(1, "uniform", true), entry(2, "read-only-storage"), entry(3, "read-only-storage"), entry(10, "uniform"), entry(14, "storage")]);
  const combineLayout = layoutOf([entry(0, "uniform"), ...[1, 2, 3, 4].map((at) => entry(at, "read-only-storage")), entry(5, "storage"), entry(6, "read-only-storage")]);
  const argsLayout = layoutOf([entry(0, "storage"), entry(1, "storage")]);
  const pipeline = (layout: GPUBindGroupLayout, from: GPUShaderModule, entryPoint: string) =>
    device.createComputePipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }), compute: { module: from, entryPoint } });
  const slotBoxes = pipeline(slotLayout, module, "slotBoxes");
  const [blocksTest, rowsListed, scatterListed] = ["blocksTest", "rowsListed", "scatterListed"].map((name) => pipeline(blockLayout, module, name));
  const combineBoxes = pipeline(combineLayout, await ctx.moduleOf(BLOCK_COMBINE), "combineBoxes");
  const listArgs = pipeline(argsLayout, await ctx.moduleOf(BLOCK_ARGS), "listArgs");
  const noBoxes = ctx.blank(32, ctx.U.STORAGE);
  const noDeviation = ctx.blank(16, ctx.U.STORAGE);
  /** Bytes of one frame's boxes of a block. */
  const blockBytes = 32 * QUARTERS;
  const boxesByRows = new Map<GPUBuffer, Map<Texture, SlotBoxes>>();
  let frame = 0;
  let sweptAt = 0;

  /** Give back the block boxes no frame has read for `UNUSED_MS`; at most once a second. */
  const sweep = (now: number): void => {
    if (now - sweptAt < 1000) return;
    sweptAt = now;
    for (const [rows, byTexture] of boxesByRows) {
      for (const [texture, boxes] of byTexture) if (now - boxes.usedAt > UNUSED_MS) { boxes.buffer.destroy(); byTexture.delete(texture); }
      if (!byTexture.size) boxesByRows.delete(rows);
    }
  };

  /** The group's listing, made with its kept lists and given back with them (`Kept.listing`). */
  const listingOf = (kept: Kept): BlockListing => {
    const blocks = Math.ceil(kept.count / BLOCK);
    kept.listing ??= {
      params: ctx.blank(32, ctx.U.UNIFORM | ctx.U.COPY_DST),
      combined: ctx.blank(blocks * blockBytes, ctx.U.STORAGE),
      listing: ctx.blank(16 + blocks * 4, ctx.U.STORAGE | ctx.U.COPY_SRC),
      args: ctx.blank(16, ctx.U.STORAGE | ctx.U.INDIRECT),
      weights: "",
    };
    return kept.listing;
  };

  /** The frame's block boxes of `texture` for `rows`, made in `pass` from its mirror where its contents changed since. */
  const boxesOf = (pass: GPUComputePassEncoder, item: Item, rows: GPUBuffer, texture: Texture, cull: GPUBuffer, offset: number, now: number): GPUBuffer => {
    let byTexture = boxesByRows.get(rows);
    if (!byTexture) boxesByRows.set(rows, (byTexture = new Map()));
    let boxes = byTexture.get(texture);
    if (!boxes) byTexture.set(texture, (boxes = { buffer: ctx.blank(Math.ceil(item.count / BLOCK) * blockBytes, ctx.U.STORAGE), key: "", usedAt: now }));
    boxes.usedAt = now;
    const key = slotKeyOf(texture, ctx.sending(texture), frame);
    if (boxes.key !== key) {
      pass.setPipeline(slotBoxes);
      pass.setBindGroup(0, ctx.bindCache.groupOf(slotLayout, [ctx.frameBuffer, { buffer: ctx.groupBuffer, size: GROUP_SIZE }, rows, ctx.mirror(texture), cull, boxes.buffer], slotBindings), [offset]);
      pass.dispatchWorkgroups(...ctx.workgroups(item.count));
      boxes.key = key;
      recordWork("block boxes made", 1);
    }
    return boxes.buffer;
  };

  /**
   * The staged frame's block boxes for `rows`, made now from its mirror under the key it will have once swapped in,
   * where all of it is on the card and `item` does not read it yet; the swap's present then makes none. The boxes are
   * those `boxesOf` would make after the swap, from the same buffer (the swap moves no byte, `gpu/stage-upload.ts`).
   */
  const boxAhead = (pass: GPUComputePassEncoder, item: Item, rows: GPUBuffer, cull: GPUBuffer, offset: number, now: number, read: (Texture | null)[]): void => {
    const staged = stagedWaiting(ctx.mirrored as ReadonlyMap<Texture, StagedMirror>);
    if (!staged || read.includes(staged)) return;
    let byTexture = boxesByRows.get(rows);
    if (!byTexture) boxesByRows.set(rows, (byTexture = new Map()));
    let boxes = byTexture.get(staged);
    if (!boxes) byTexture.set(staged, (boxes = { buffer: ctx.blank(Math.ceil(item.count / BLOCK) * blockBytes, ctx.U.STORAGE), key: "", usedAt: now }));
    boxes.usedAt = now;
    const key = swappedKeyOf(staged);
    if (boxes.key === key) return;
    pass.setPipeline(slotBoxes);
    pass.setBindGroup(0, ctx.bindCache.groupOf(slotLayout, [ctx.frameBuffer, { buffer: ctx.groupBuffer, size: GROUP_SIZE }, rows, ctx.mirrored.get(staged)!.buffer, cull, boxes.buffer], slotBindings), [offset]);
    pass.dispatchWorkgroups(...ctx.workgroups(item.count));
    boxes.key = key;
    recordWork("block boxes ahead", 1);
  };

  /** Workgroups along x and y for `count` invocations, `BLOCKS_A_GROUP` a workgroup. */
  const blockGroups = (count: number): [number, number] => {
    const groups = Math.ceil(Math.max(1, count) / BLOCKS_A_GROUP);
    return [Math.min(groups, 65535), Math.ceil(groups / 65535)];
  };

  /** The combine, the block test, the listed blocks' arguments, their rows' test, the scan and the listed scatter. */
  const dispatchListed = (pass: GPUComputePassEncoder, blocks: number, groups: { combine: GPUBindGroup; block: GPUBindGroup; cull: GPUBindGroup }, listing: BlockListing, offset: number, valued: boolean): void => {
    pass.setPipeline(combineBoxes);
    pass.setBindGroup(0, groups.combine);
    pass.dispatchWorkgroups(...blockGroups(blocks * QUARTERS));
    pass.setPipeline(valued ? ctx.looks.compute(blockLayout, CULL_ENGINE + CULL_BLOCKS, "blocksTest") : blocksTest);
    pass.setBindGroup(0, groups.block, [offset]);
    pass.dispatchWorkgroups(...blockGroups(blocks));
    pass.setPipeline(listArgs);
    pass.setBindGroup(0, ctx.bindCache.groupOf(argsLayout, [listing.listing, listing.args]));
    pass.dispatchWorkgroups(1);
    pass.setPipeline(valued ? ctx.looks.compute(blockLayout, CULL_ENGINE + CULL_BLOCKS, "rowsListed") : rowsListed);
    pass.setBindGroup(0, groups.block, [offset]);
    pass.dispatchWorkgroupsIndirect(listing.args, 0);
    pass.setPipeline(scan);
    pass.setBindGroup(0, groups.cull, [offset]);
    pass.dispatchWorkgroups(1);
    pass.setPipeline(scatterListed);
    pass.setBindGroup(0, groups.block, [offset]);
    pass.dispatchWorkgroupsIndirect(listing.args, 0);
  };

  /**
   * Write the combine's weights, quarter count and tween pair where they changed: the pair of `tweenPairOf` where the
   * positions stage measured the blend's deviation (`measured`), else none (slot 4), and the interval sum alone bounds.
   */
  const writeWeights = (listing: BlockListing, weights: number[], blocks: number, measured: boolean): void => {
    const pair = measured ? tweenPairOf(weights, weights.map((weight) => weight !== 0)) : { near: 4, far: 4, share: 0 };
    const key = `${weights.join(" ")} ${pair.near} ${pair.far} ${pair.share}`;
    if (listing.weights === key) return;
    listing.weights = key;
    const bytes = new ArrayBuffer(32);
    const floats = new Float32Array(bytes);
    const words = new Uint32Array(bytes);
    floats.set(weights);
    words[4] = blocks * QUARTERS;
    words[5] = pair.near;
    words[6] = pair.far;
    floats[7] = pair.share;
    device.queue.writeBuffer(listing.params, 0, bytes);
  };

  /** The frames `item` reads with a weight, by slot (null: not read), or null where a weighted frame is missing. */
  const framesOf = (item: Item, weights: number[]): (Texture | null)[] | null => {
    const u = item.material.uniforms as Uniforms;
    const textures = SLOTS.map((name, slot) => (weights[slot] !== 0 ? (u[name]?.value as Texture | null | undefined) ?? null : null));
    return textures.some((texture, slot) => weights[slot] !== 0 && !texture) ? null : textures;
  };

  return {
    cull(pass, item, rows, offset, kept, side, pyramid, levels) {
      const weights = BLOCK_CULLED ? weightsOf(ctx, item) : null;
      const textures = weights ? framesOf(item, weights) : null;
      if (!weights || !textures) return false;
      const now = performance.now();
      frame++;
      sweep(now);
      const blocks = Math.ceil(item.count / BLOCK);
      const boxes = textures.map((texture) => (texture ? boxesOf(pass, item, rows, texture, kept.cull[side], offset, now) : noBoxes));
      const listing = listingOf(kept);
      const deviation = ctx.positionsStage.deviationOf(item);
      writeWeights(listing, weights, blocks, deviation !== null);
      const group = { buffer: ctx.groupBuffer, size: GROUP_SIZE };
      const block = ctx.bindCache.groupOf(blockLayout, [ctx.frameBuffer, group, rows, ctx.positionsOf(item)[1], pyramid, kept.flags, kept.list, kept.blocks,
        levels, kept.cull[side], listing.combined, listing.listing], blockBindings);
      const cull = ctx.bindings(ctx.cullLayout, [ctx.frameBuffer, ctx.groupBuffer, rows, ctx.positionsOf(item)[1], pyramid, kept.flags, kept.list,
        kept.blocks, kept.counts, levels, kept.cull[side], ctx.noList]);
      const combine = ctx.bindCache.groupOf(combineLayout, [listing.params, ...boxes, listing.combined, deviation ?? noDeviation]);
      dispatchListed(pass, blocks, { combine, block, cull }, listing, offset, ctx.looks.valued(item));
      if (BOXES_AHEAD) boxAhead(pass, item, rows, kept.cull[side], offset, now, textures);
      return true;
    },
    held: () => [...boxesByRows.values()].reduce((sum, byTexture) => sum + [...byTexture.values()].reduce((one, boxes) => one + boxes.buffer.size, 0), 0),
    dispose() {
      for (const byTexture of boxesByRows.values()) for (const boxes of byTexture.values()) boxes.buffer.destroy();
      boxesByRows.clear();
      noBoxes.destroy();
      noDeviation.destroy();
    },
  };
}
