/**
 * The shared engine's place in the drawer (`spec/rendering/md60.md`): the shared positions stage and the row store,
 * which groups this frame draw from them, and the culling dispatch that tests a group from its stored shapes or, for
 * an engine group, from shapes computed in the test (`gpu/shader-cull-engine.ts`). An engine group stores no shape: its
 * draws compute each row's shape (`Group.flags` bit 2) from the store's rows (bit 16) and the stage's positions.
 */
import type { Texture } from "three";
import type { DrawerContext, Held, Item, Kept } from "./drawer-context";
import { positionsStageFor } from "./positions-stage";
import { rowStoreFor } from "./row-store";
import { CULL_ENGINE } from "./shader-cull-engine";
import { CULL } from "./shaders";
import { CULL_BLOCKS } from "./shader-cull-blocks";
import { blockCullerFor } from "./cull-blocks";
import { engineSplatPixelsOf, engineSplatterFor, engineSplatPlan, type EngineSplatter } from "./splat-engine";
import { SPLAT_PIXELS, splatPlan } from "./splat";
import { deviceKey, profileOf } from "../points/device-profile";
import type { FrameView } from "./drawer-context";
import { listedShapesFor } from "./listed-shapes";

export async function drawerEngine(ctx: DrawerContext) {
  const positionsStage = positionsStageFor({ device: ctx.device, slotsRead: ctx.slotsRead, mirror: ctx.mirror, sending: ctx.sending, noPositions: ctx.noPositions });
  const rowStore = rowStoreFor(ctx.device, (bytes) => { ctx.uploaded += bytes; });
  const module = await ctx.moduleOf(CULL_ENGINE + CULL_BLOCKS);
  const engineTest = ctx.compute(ctx.cullLayout, module, "test");
  const engineScan = ctx.compute(ctx.cullLayout, module, "scan");
  const engineScatter = ctx.compute(ctx.cullLayout, module, "scatter");
  const blockCuller = await blockCullerFor(ctx, module, engineScan);
  let engineItems = new Set<Item>();
  const enginePixels = ctx.splatter ? 0 : engineSplatPixelsOf(profileOf(deviceKey(ctx.adapter?.info)));
  const engineSplatter: EngineSplatter | null = enginePixels > 0 ? await engineSplatterFor(ctx.device, ctx.format, enginePixels, ctx.moduleOf) : null;
  // Each culled engine group's listed rows' records, which its quads read (`gpu/listed-shapes.ts`).
  const listedShapes = await listedShapesFor(ctx);

  /** The items a frame splats: the boot splat path's (`gpu/splat.ts`), else the size bin's (`gpu/splat-engine.ts`); call after `prepareEngine`. */
  const splatPlanFor = (items: readonly Item[], view: FrameView): Item[] => (ctx.splatter
    ? splatPlan(items.filter((item) => item.count > 0 && !ctx.looks.valued(item)), Boolean(view.tile))
    : engineSplatter ? engineSplatPlan(items, view, ctx.samples, (item) => engineItems.has(item), (item) => rowStore.extentOf(item), enginePixels) : []);

  /** The frame's engine groups and blends, found before its uniforms are written; call once an encoding. */
  const prepareEngine = (items: readonly Item[]): void => {
    engineItems = rowStore.prepare(items, (texture) => ctx.released.has(texture));
    positionsStage.prepare(items);
  };

  /** The shared positions stage's blends, in one compute pass stamped `positions`, before any pass reads positions; whether it ran. */
  const encodeEngine = (encoder: GPUCommandEncoder, timestampWrites?: GPUComputePassTimestampWrites): boolean => {
    if (!positionsStage.stale()) return false;
    const pass = encoder.beginComputePass({ timestampWrites });
    positionsStage.encodeInto(pass);
    pass.end();
    return true;
  };

  /** Whether `item` draws from the row store this frame. */
  const isEngine = (item: Item): boolean => engineItems.has(item);

  /** Whether `item`'s draws compute its shapes rather than read stored ones: an engine group, or one drawn whole. */
  const computes = (item: Item): boolean => engineItems.has(item) || (Boolean(item.computedShapes) && !item.layered);

  /** The buffer of `item`'s rows: the store's, or its texture mirrored as it is. */
  const rowsOf = (item: Item): GPUBuffer => (engineItems.has(item) ? (rowStore.bufferOf(item) as GPUBuffer) : ctx.mirror(item.rows as Texture | null));

  /**
   * One culled group's test, scan and scatter into its kept lists' side `side`: from its stored shapes and their block
   * boxes, or, for an engine group, block first (`gpu/cull-blocks.ts`), or where that cannot run from its rows and the
   * positions its `positionsFrom` slot reads.
   */
  const cullItem = (pass: GPUComputePassEncoder, item: Item, offset: number, held: Held, kept: Kept, side: number, pyramid: GPUBuffer, levels: GPUBuffer): void => {
    const engine = engineItems.has(item), valued = ctx.looks.valued(item);
    if (engine && blockCuller.cull(pass, item, rowsOf(item), offset, kept, side, pyramid, levels)) return;
    pass.setBindGroup(0, ctx.bindings(ctx.cullLayout, [ctx.frameBuffer, ctx.groupBuffer, rowsOf(item), engine ? ctx.positionsOf(item)[1] : held.shapes, pyramid,
      kept.flags, kept.list, kept.blocks, kept.counts, levels, kept.cull[side], engine ? ctx.noList : held.bounds]), [offset]);
    pass.setPipeline(valued ? ctx.looks.compute(ctx.cullLayout, engine ? CULL_ENGINE + CULL_BLOCKS : CULL, "test") : engine ? engineTest : ctx.test);
    pass.dispatchWorkgroups(...ctx.workgroups(item.count));
    pass.setPipeline(engine ? engineScan : ctx.scan);
    pass.dispatchWorkgroups(1);
    pass.setPipeline(engine ? engineScatter : ctx.scatter);
    pass.dispatchWorkgroups(...ctx.workgroups(item.count));
  };

  return {
    positionsStage: { enumerable: true, get: () => positionsStage },
    rowStore: { enumerable: true, get: () => rowStore },
    blockCuller: { enumerable: true, get: () => blockCuller },
    encodeEngine: { enumerable: true, get: () => encodeEngine },
    prepareEngine: { enumerable: true, get: () => prepareEngine },
    isEngine: { enumerable: true, get: () => isEngine },
    computes: { enumerable: true, get: () => computes },
    rowsOf: { enumerable: true, get: () => rowsOf },
    cullItem: { enumerable: true, get: () => cullItem },
    engineSplatter: { enumerable: true, get: () => engineSplatter },
    listedShapes: { enumerable: true, get: () => listedShapes },
    splatPixels: { enumerable: true, get: () => SPLAT_PIXELS || enginePixels },
    splatPlanFor: { enumerable: true, get: () => splatPlanFor },
  };
}
