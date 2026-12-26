/**
 * Steps of a WebGPU frame's encoding (`gpu/drawer-encode.ts`), each with one responsibility: the copies' rows kept
 * near home while the far volume stands in, the stored shapes made again, the parts depth, the splat pass, the names
 * of the passes a frame runs, and the regions' passes after the translucent items.
 */
import { htmlBoot } from "../../state/html-boot";
import { farAtomsSmall, NearLists, type NearList } from "./near-rows";
import { GROUP_SIZE, SHAPE } from "./shaders";
import { drawnSize, type DrawerContext, type FrameView, type Held, type Item } from "./drawer-context";

/** One item a frame draws: its window in the group buffer and, for atoms and bonds, what the card holds of it. */
export interface LiveItem { item: Item; offset: number; held: Held | null }

/** A pass's timestamp writes, or undefined where the frame is not timed. */
export type PassStamps = GPUComputePassTimestampWrites | undefined;

/** Opens a render pass of the frame (`drawer-encode.ts` `pass`). */
export type OpenPass = (name: "resolve" | "seeds" | "drawn" | "translucent" | "region-fill" | "region-edge" | "density-underlay" | "layer-seeds" | "layer",
  first: boolean, last: boolean, stamped?: boolean) => GPURenderPassEncoder;

/**
 * While the far volume stands in for the copies, each copy group's rows near home alone, where every far atom is too
 * small to be drawn (`gpu/near-rows.ts`).
 * @param marchesFar whether this frame marches the far copies as one volume
 * @param farItem the far volume item
 * @returns the near list of each item drawn so, empty where none is
 */
export function nearOnlyOf(ctx: DrawerContext, items: readonly Item[], view: FrameView, farItem: Item | undefined, marchesFar: boolean,
  encoder: GPUCommandEncoder): Map<Item, NearList> {
  const nearOnly = new Map<Item, NearList>();
  if (!marchesFar || !view.farLattice || htmlBoot("__CAVITAS_NEAR_ROWS__") === false) return nearOnly;
  ctx.nearLists ??= new NearLists(ctx.device);
  const lists = new Map<Item, NearList>();
  for (const item of items) {
    if (!(item.copies || (item.marker && ctx.pairListed)) || !item.farLod || !item.rows || (item.kind !== "atoms" && item.kind !== "bonds")) continue;
    lists.set(item, ctx.nearLists.of(ctx.mirror(item.rows), item.count, item.kind === "bonds", item.kind === "atoms" ? ctx.copiesIn(item.rows) : 0, view.farLattice, encoder));
  }
  let widest: number | null = 0;
  for (const list of lists.values()) widest = widest === null || list.widest === null ? null : Math.max(widest, list.widest);
  const cells = farItem!.farCells!;
  if (lists.size && widest !== null && farAtomsSmall(widest, cells.low, cells.high, view.farLattice, farItem!.modelView, view.projection, view.height)) {
    for (const [item, list] of lists) nearOnly.set(item, list);
  }
  return nearOnly;
}

/**
 * Every stored-shape row's shape in its mesh's own space, made again only where the positions or the uniforms it reads
 * moved.
 * @returns the items whose shapes were made
 */
export function shapeStaleRows(ctx: DrawerContext, encoder: GPUCommandEncoder, live: readonly LiveItem[], stamps: PassStamps): LiveItem[] {
  const stale = live.filter(({ item, held }) => held && !ctx.computes(item) && held.shapedFor !== ctx.shapedFrom(item));
  if (!stale.length) return stale;
  const shaping = encoder.beginComputePass({ timestampWrites: stamps });
  ctx.looks.bind(shaping);
  for (const { item, offset, held } of stale) {
    if (!held) continue;
    held.shapedFor = ctx.shapedFrom(item);
    shaping.setPipeline(ctx.looks.valued(item) ? ctx.looks.compute(ctx.shapeLayout, SHAPE, "shape") : ctx.shapeAll);
    shaping.setBindGroup(0, ctx.bindings(ctx.shapeLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(item.rows), ...ctx.positionsOf(item), held.shapes, held.batch, held.bounds]),
      [offset]);
    shaping.dispatchWorkgroups(...ctx.workgroups(item.count));
  }
  shaping.end();
  return stale;
}

/**
 * The edged parts' widened silhouettes alone, into the parts depth an edge_through="parts" border is cut by.
 * @param drawFor the draw bind group of live item n (`drawer-encode.ts`), here for the parts
 */
export function writePartsDepth(ctx: DrawerContext, encoder: GPUCommandEncoder, live: readonly LiveItem[], viewport: [number, number, number, number],
  frameTargets: ReturnType<DrawerContext["targetsFor"]>, drawFor: (n: number) => GPUBindGroup): void {
  const writing = live.map((_, n) => n).filter((n) => live[n].item.partsWriter);
  if (!writing.length) return;
  frameTargets.parts ??= ctx.device.createTexture({ size: [frameTargets.width, frameTargets.height], format: "depth32float",
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const parts = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: {
    view: ctx.bindCache.viewOf(frameTargets.parts!), depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 1 } });
  parts.setViewport(...viewport, 0, 1);
  ctx.looks.bind(parts);
  for (const n of writing) {
    parts.setPipeline(ctx.writerFor(live[n].item));
    parts.setBindGroup(0, drawFor(n), [live[n].offset]);
    parts.draw(4, live[n].item.count);
  }
  parts.end();
}

/**
 * The atoms the splat pass draws, into the targets cleared for them, before every other draw: the stored-shape splat
 * where the drawer has one, else the engine's size bin.
 * @param resolveOpen opens the pass that resolves the splatted pixels
 * @returns the splat pass's row counts, one buffer a splatted item
 */
export function splatItems(ctx: DrawerContext, encoder: GPUCommandEncoder, view: FrameView, splats: readonly LiveItem[],
  resolveOpen: () => GPURenderPassEncoder, depthFormat: GPUTextureFormat, stamps: PassStamps): GPUBuffer[] {
  if (!splats.length) return [];
  const shared = { frame: ctx.frameBuffer, group: ctx.groupBuffer, groupSize: GROUP_SIZE };
  if (ctx.splatter) {
    ctx.splatter.run(encoder, drawnSize(view), splats.map(({ item, offset, held }) => ({ offset, count: item.count, rows: ctx.mirror(item.rows),
      shapes: (held as Held).shapes, batch: (held as Held).batch, positions: ctx.positionsOf(item) })), shared, resolveOpen, depthFormat, stamps);
  } else if (ctx.engineSplatter) {
    ctx.engineSplatter.run(encoder, drawnSize(view), splats.map(({ item, offset }) => ({ offset, count: item.count, rows: ctx.rowsOf(item), positions: ctx.positionsOf(item)[1], valued: ctx.looks.valued(item) })),
      { ...shared, looks: ctx.looks }, resolveOpen, depthFormat, stamps);
  }
  return (ctx.splatter ?? ctx.engineSplatter)?.counts.slice(0, splats.length) ?? [];
}

/**
 * The farthest depth of every pixel's samples, then of every 2x2 block of the level below, in one compute pass.
 * @param frameTargets the frame's targets, whose pyramid levels and bind groups it fills
 */
export function encodePyramid(ctx: DrawerContext, encoder: GPUCommandEncoder, frameTargets: ReturnType<DrawerContext["targetsFor"]>, stamps: PassStamps): void {
  const pyramid = encoder.beginComputePass({ timestampWrites: stamps });
  frameTargets.sizes.forEach(([w, h], level) => {
    const single = frameTargets.samples === 1;
    pyramid.setPipeline(level === 0 ? (single ? ctx.firstLevelSingle : ctx.firstLevel) : (single ? ctx.nextLevelSingle : ctx.nextLevel));
    pyramid.setBindGroup(0, frameTargets.steps[level]);
    pyramid.dispatchWorkgroups(Math.ceil(w / 16), Math.ceil(h / 16));
  });
  pyramid.end();
}

/** What a frame runs, for `ranPasses`. */
export interface FrameRuns {
  blended: boolean; points: boolean; shapes: boolean; splat: boolean; culled: boolean; records: boolean; layerCulled: boolean;
  hasDensity: boolean; fuseDensity: boolean; marchesFar: boolean; effectsOn: boolean; hasSurface: boolean;
}

/**
 * The names of the passes a frame runs, in the order they run (`gpu/pass-timing.ts`).
 * @param runs what the frame runs
 * @returns the pass names
 */
export function ranPasses(ctx: DrawerContext, view: FrameView, runs: FrameRuns): string[] {
  const ran = [...(runs.blended ? ["positions"] : []), ...(runs.points ? ["points"] : []), ...(runs.shapes ? ["shapes"] : []), ...(runs.splat ? ["splat", "resolve"] : []),
    ...(runs.culled ? [...(runs.records ? ["seed-shapes"] : []), "seeds", "pyramid", "cull", ...(runs.records ? ["fresh-shapes"] : []), "drawn"] : ["drawn"])];
  const layerNames = runs.layerCulled ? ["layer-seeds", "layer-pyramid", "layer-cull", "layer"] : [];
  if (runs.hasDensity) ran.push(...(ctx.density!.needsSnapshot ? ["density-depth", "density-underlay"] : []), ...(ctx.density!.buildsSurface ? ["density-surface"] : []), ...(ctx.density!.isContour || runs.fuseDensity ? [] : ["density-overlay"]));
  ran.splice(ran.includes("density-underlay") ? ran.indexOf("density-underlay") + 1 : ran.indexOf("drawn") + 1, 0, ...layerNames);
  if (runs.marchesFar) ran.splice(ran.includes("layer") ? ran.indexOf("layer") + 1 : ran.indexOf("drawn") + 1, 0, "far-volume");
  if (runs.effectsOn) ran.push(...(view.effects!.ambientOcclusion ? ["ao"] : []), "effects");
  if (runs.hasSurface) ran.unshift("region-surface", ...(ctx.regions.marches ? ["region-march"] : []), ...(ctx.regions.computesEdges ? ["region-edge-compute"] : []));
  if (ctx.regions.bakes) ran.unshift("region-bake");
  return ran;
}

/**
 * Whether a frame's surfaces and line sets may leave their fragment depth to the rasteriser: under an orthographic
 * camera `depthOf` (`gpu/shader-common.ts`) is the same affine map of view depth the rasteriser interpolates, so the
 * two differ by float rounding alone, and without a written depth the card rejects hidden fragments before shading.
 * Only at one sample a pixel: with four, the rasteriser's depth is taken at each sample while a sphere writes one depth
 * at the pixel's centre, which moved up to 0.46 % of a supercell's pixels where a face cuts an atom. Perspective keeps
 * the written depth, as the buffer holds depth linear in distance. `__CAVITAS_PLANAR_DEPTH__ = false`
 * keeps it everywhere.
 * @param ctx the drawer
 * @param view the frame
 * @returns true where the planar fragment entry points may be used
 */
export function planarDepthOf(ctx: DrawerContext, view: FrameView): boolean {
  return ctx.samples === 1 && view.projection.elements[15] > 0.5 && htmlBoot("__CAVITAS_PLANAR_DEPTH__") !== false;
}

/**
 * The regions' passes of a streamed frame: each cell built, filled and gathered in turn, then the edge pass over the
 * rest.
 * @returns the names of the passes run
 */
function streamedRegions(ctx: DrawerContext, encoder: GPUCommandEncoder, live: readonly LiveItem[], afterRegions: readonly number[],
  pass: OpenPass, everyRow: (into: GPURenderPassEncoder, n: number) => void): string[] {
  const cells = afterRegions.filter(n => live[n].item.kind === "regions");
  const lastCell = afterRegions.indexOf(cells[cells.length - 1]);
  let cell = 0;
  for (const n of afterRegions.slice(0, lastCell + 1)) {
    const item = live[n].item;
    if (item.kind === "regions") ctx.regions.buildCell(encoder, item, cell === 0, cell === cells.length-1);
    const fill = pass("region-fill", false, false, false);
    everyRow(fill, n); fill.end();
    if (item.kind === "regions") {
      ctx.regions.gatherCell(encoder, item, cell === 0, cell === cells.length - 1); cell++;
    }
  }
  const edge = pass("region-edge", false, true);
  for (const n of afterRegions.slice(lastCell + 1)) everyRow(edge, n);
  edge.end();
  return ["region-surface", "region-edge"];
}

/**
 * The regions' passes after the translucent items: their fill, then their edge where they have an outline.
 * @param afterRegions the live items from the first regions item on
 * @returns the names of the passes run
 */
export function drawRegions(ctx: DrawerContext, encoder: GPUCommandEncoder, live: readonly LiveItem[], afterRegions: readonly number[],
  pass: OpenPass, everyRow: (into: GPURenderPassEncoder, n: number) => void): string[] {
  if (ctx.regions.streamed) return streamedRegions(ctx, encoder, live, afterRegions, pass, everyRow);
  const fill = pass("region-fill", false, !ctx.regions.hasOutline);
  const edgeAt = afterRegions.findIndex(n => live[n].item.kind === "region-edge");
  for (const n of edgeAt < 0 ? afterRegions : afterRegions.slice(0, edgeAt)) everyRow(fill, n);
  fill.end();
  if (!ctx.regions.hasOutline) return ["region-fill"];
  const edge = pass("region-edge", false, true);
  for (const n of afterRegions.slice(edgeAt)) everyRow(edge, n);
  edge.end();
  return ["region-fill", "region-edge"];
}
