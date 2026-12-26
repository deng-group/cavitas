import { DensitySurfaces } from "./density";
import { FarVolume } from "./far-volume";
import { NEAR_REACH } from "./near-rows";
import { cullingPays } from "./cull-worth";
import { drawRegions, encodePyramid, nearOnlyOf, planarDepthOf, ranPasses, shapeStaleRows, splatItems, writePartsDepth } from "./drawer-encode-steps";
import { htmlBoot } from "../../state/html-boot";
import { type DataTexture, type Texture } from "three";
import { overhangs, viewportOf } from "./tile-viewport";
import { markerPairs } from "./marker-pair";
import { piecesFor } from "./pieces";
import { coverListBuffer } from "./coverage";
import { type PointsFrame } from "../points/frame";
import type { PointsShown } from "../points/scene";
import { BLOCK, GROUP_BYTES, GROUP_SIZE } from "./shaders";
import { Item, FrameView, drawnSize, samplesFor, Held, Kept, DrawerContext } from "./drawer-context";
import { PASSES, type PointStamps } from "./pass-timing";
import { boundAudit, profilePoints, profileWordStats } from "../points/kernels";
export function drawerEncode(ctx: DrawerContext) {
  let last: { items: readonly Item[]; view: FrameView } | null = null;
  let pointsPending = false;
  /** Whether the last frame left buried rows out. */
  let leftBuriedOut = false;

  /** The passes the last encoded frame ran: all of them when it culled, else the shapes and one draw. */
  let lastRan: string[] = [];

  /** What the last encoded frame culled, for a timed frame to count. */
  let lastCulled: { kind: string; total: number; counts: GPUBuffer }[] = [];

  /** The splat pass's row counts of the last encoded frame, one buffer a splatted item. */
  let lastSplatted: GPUBuffer[] = [];

  /** A timed frame's passes, in the order they run; each stamps its start and end. */
  const stamps = ctx.stamped ? ctx.device.createQuerySet({ type: "timestamp", count: 2 * PASSES.length }) : null;
  const stampsResolved = stamps ? ctx.device.createBuffer({ size: 16 * PASSES.length, usage: ctx.U.QUERY_RESOLVE | ctx.U.COPY_SRC }) : null;
  let stamping = false;
  const stampsFor = (name: (typeof PASSES)[number]) => {
    if (!stamps || !stamping) return undefined;
    const at = PASSES.indexOf(name) * 2;
    return { querySet: stamps, beginningOfPassWriteIndex: at, endOfPassWriteIndex: at + 1 };
  };
  const encode = (items: readonly Item[], view: FrameView, resolve: GPUTextureView, whole: boolean, encoder: GPUCommandEncoder, again = false): void => {
    ctx.samples = samplesFor(ctx, items, view);
    // Drawn whole wherever culling would cost more than it saves (gpu/cull-worth.ts): the picture is the same, and the region march and its composite are left in one tile render pass whose targets nothing keeps.
    if (!whole) whole = !(leftBuriedOut = cullingPays(items, view, leftBuriedOut));
    ctx.keepOnly(items);
    ctx.hulls.startFrame();
    ctx.prepareEngine(items);
    ctx.looks.encode(encoder, items);
    const pointed = items.filter((item) => item.points);
    const points = pointed.length ? ctx.pointerFor() : null;
    points?.keepOnly(new Set(pointed.map((item) => (item.points as PointsShown).source)));
    const splatting = ctx.splatPlanFor(items, view);
    let splatBase = 0;
    const splatted = new Map(splatting.map((item) => [item, (splatBase += item.count) - item.count]));
    // The far copies as one volume (`gpu/far-volume.ts`): on a moving frame drawn smaller, one sample a pixel; it reads the depth, so the passes keep it.
    const farItem = items.find((item) => item.kind === "far-volume");
    const marchesFar = htmlBoot("__CAVITAS_FAR_VOLUME__") !== false && Boolean(farItem?.farCells) && !items.some(ctx.looks.valued) && (view.share ?? 1) < 1 && ctx.samples === 1;
    const nearOnly = nearOnlyOf(ctx, items, view, farItem, marchesFar, encoder);
    ctx.writeUniforms(items, view, whole, splatted, nearOnly);
    const hasDensity = items.some(item => item.kind === "density");
    if (hasDensity) {
      ctx.density ??= new DensitySurfaces(ctx);
      ctx.density.prepare(items, view);
      if (ctx.bandOnly && ctx.density.replay(encoder, resolve)) { lastRan = ["density-surface", "density-overlay"]; return; }
    } else if (view.warming) ctx.density?.warm(ctx.depthFormatOf(items));
    else if (ctx.density) { ctx.density.dispose(); ctx.density = null; }
    const depthFormat = ctx.depthFormatOf(items);
    ctx.regions.prepare(items, view, depthFormat);
    // Opt-in diagnostic splits measure each draw at the cost of extra multisample store/load cycles.
    const regionItems = htmlBoot("__CAVITAS_REGION_PASSES__") === true || ctx.regions.streamed ? items.filter(item => item.kind === "regions") : [];
    const fuseDensity = hasDensity && ctx.density!.reusesSurface && !regionItems.length;
    const needsCulling = !whole && items.some(item => item.culled || item.layered);
    // The shared effects stage (`gpu/screen-effects.ts`) reads the opaque depth after the opaque items: no pass before it is the last.
    const effectsOn = Boolean(view.effects) && !marchesFar;
    let effectsPending = effectsOn;
    const transient = !effectsOn && (!hasDensity || ctx.density!.isContour) && !needsCulling && !splatting.length && !regionItems.length && htmlBoot("__CAVITAS_TRANSIENT__") !== false;
    const frameTargets = ctx.targetsFor(ctx.frameCapacity ?? drawnSize(view), drawnSize(view), depthFormat, needsCulling, transient, view.warming);
    const { colour, depth } = frameTargets;
    // The shared positions stage: every tween or curve blended once, before any pass reads positions.
    const blended = ctx.encodeEngine(encoder, stampsFor("positions"));
    const hasSurface = ctx.regions.surface(encoder);
    if (hasDensity) ctx.density!.surface(encoder);

    const [r, g, b, a] = view.background;
    const planar = planarDepthOf(ctx, view), viewport = viewportOf(view, overhangs(ctx, items, view));
    // Every pass draws into the drawn rectangle of targets that may be larger (`gpu/drawer-present.ts`); at one sample into the output itself.
    const pass = (name: "resolve" | "seeds" | "drawn" | "translucent" | "region-fill" | "region-edge" | "density-underlay" | "layer-seeds" | "layer", first: boolean, last: boolean, stamped = true) => { last &&= !(hasDensity && !ctx.density!.isContour && !fuseDensity) && !effectsPending; const opened = encoder.beginRenderPass({
      colorAttachments: [ctx.samples === 1
        ? { view: resolve, loadOp: first ? "clear" : "load", storeOp: "store", clearValue: { r: r * a, g: g * a, b: b * a, a } }
        : { view: ctx.bindCache.viewOf(colour), resolveTarget: last ? resolve : undefined,
          loadOp: first ? "clear" : "load", storeOp: last ? "discard" : "store", clearValue: { r: r * a, g: g * a, b: b * a, a } }],
      depthStencilAttachment: { view: ctx.bindCache.viewOf(depth), depthLoadOp: first ? "clear" : "load", depthStoreOp: last && !marchesFar ? "discard" : "store",
        depthClearValue: 1,
        ...(depthFormat === ctx.STENCILLED ? { stencilLoadOp: first ? "clear" : "load", stencilStoreOp: last ? "discard" : "store", stencilClearValue: 0 } : {}) },
      timestampWrites: stamped ? stampsFor(name) : undefined,
    }); opened.setViewport(...viewport, 0, 1); ctx.looks.bind(opened); return opened; };
    const live = items.filter((item) => item.count > 0).map((item) => ({
      item, offset: items.indexOf(item) * GROUP_BYTES, held: item.kind === "atoms" || item.kind === "bonds" ? ctx.heldFor(item) : null,
    }));
    const pointsFrame = (n: number): PointsFrame => ({
      shown: live[n].item.points as PointsShown, material: live[n].item.material, projection: view.projection, modelView: live[n].item.modelView,
      size: [view.width, view.height], tile: view.tile ?? { left: 0, top: 0, width: view.width, height: view.height },
      frame: ctx.frameBuffer, group: ctx.groupBuffer, groupOffset: live[n].offset, groupSize: GROUP_SIZE, depthFormat, looks: ctx.looks.sites,
    });
    const detail = profilePoints && stamping && stamps ? {
      classify: stampsFor("points-classify"), splat: stampsFor("points-splat"), sticks: stampsFor("points-sticks"),
    } as PointStamps : undefined;
    const pointing = points ? live.map((_, n) => n).filter((n) => live[n].item.points && points.prepare(encoder, pointsFrame(n), stampsFor("points"), detail)) : [];
    ctx.lastPointWrites = (profileWordStats || boundAudit) && pointing.length ? points?.counters ?? null : null;
    ctx.lastPointMeasurement = pointing.length === 1 ? points?.measurement ?? null : null;
    pointsPending = pointed.length > 0 && pointing.length < pointed.length;
    /** Each points scene's coverage, over the opaque meshes and under the translucent ones. */
    const covered = (into: GPURenderPassEncoder) => {
      for (const n of pointing) points?.cover(into, pointsFrame(n));
      for (const n of pointing) points?.seeThrough(into, pointsFrame(n));
    };
    const drawFor = (n: number, list: GPUBuffer, at = 0, forParts = false, listed = live[n].item.count) => ctx.bindCache.groupOf(ctx.drawLayout, [
      ctx.frameBuffer, { buffer: ctx.groupBuffer, size: GROUP_SIZE }, ctx.rowsOf(live[n].item), ctx.listedShapes.bufferOf(live[n].held as Held) ?? (live[n].held as Held).shapes,
      list === ctx.noList ? list : { buffer: list, offset: at * 4, size: Math.max(16, listed * 4) },
      ctx.mirror(live[n].item.material.uniforms.sectorRows?.value as Texture | null),
      ctx.bindCache.viewOf(forParts || !frameTargets.parts ? ctx.noParts : frameTargets.parts), ...ctx.positionsOf(live[n].item)]);
    const transparentAll = live.map((_, n) => n).filter((n) => !live[n].item.partsWriter && live[n].item.material.transparent);
    const paired = markerPairs(live.map(({ item }) => item), transparentAll, (a, b) => {
      const first = ctx.positionsOf(a), second = ctx.positionsOf(b);
      return first.length === second.length && first.every((buffer, at) => buffer === second[at]);
    });
    /** The coverage pass's points of item n (gpu/coverage.ts): the tail of its list this frame draws. */
    const drawCoverage = (into: GPURenderPassEncoder, n: number) => {
      const { item, offset } = live[n];
      const list = coverListBuffer(ctx.device, item.rows as DataTexture, ctx.isEngine(item) ? ctx.rowStore.inverseOf(item) : null);
      if (!list || item.count <= 0) return;
      into.setScissorRect(0, 0, ...drawnSize(view));
      into.setPipeline(ctx.coverPipelineFor(depthFormat, ctx.looks.valued(item)));
      into.setBindGroup(0, ctx.bindings(ctx.coverLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.rowsOf(item), list, ...ctx.positionsOf(item)]), [offset]);
      into.draw(item.count, 1, item.firstVertex ?? 0);
    };
    const everyRow = (into: GPURenderPassEncoder, n: number, layer?: "depth" | "colour") => {
      const { item, offset } = live[n];
      if (paired.taken.has(n)) return;
      const border = paired.pairs.get(n);
      if (border !== undefined) {
        const line = live[border];
        into.setScissorRect(0, 0, ...drawnSize(view));
        into.setPipeline(ctx.pairPipelineFor(depthFormat));
        const group = { buffer: ctx.groupBuffer as GPUBuffer, size: GROUP_SIZE };
        into.setBindGroup(0, ctx.bindCache.groupOf(ctx.pairLayout, [ctx.frameBuffer, group, ctx.mirror(line.item.rows), (line.held as Held).shapes, group,
          ctx.mirror(item.rows), (live[n].held as Held).shapes, ...ctx.positionsOf(item), ...(ctx.pairListed ? [nearOnly.get(line.item)?.list ?? ctx.noList] : [])]),
        [line.offset, offset]);
        const near = nearOnly.get(line.item);
        if (near) into.drawIndirect(near.args, 0);
        else into.draw(4, item.count);
        return;
      }
      if (item.kind === "density") { ctx.density!.contours(into, depthFormat); return; }
      if (item.kind === "regions") { ctx.regions.fill(into, item); return; }
      if (item.kind === "coverage") { drawCoverage(into, n); return; }
      if (item.kind === "region-edge") { ctx.regions.edge(into); return; }
      into.setScissorRect(0, 0, ...drawnSize(view));
      if (item.kind === "pieces") { (ctx.pieces ??= piecesFor(ctx)).draw(into, item, offset, depthFormat, view); return; }
      if (item.points) {
        points?.draw(into, pointsFrame(n));
        return;
      }
      into.setPipeline(ctx.pipelineFor(item, depthFormat, layer, planar));
      into.setStencilReference(item.material.stencilRef);
      if (item.geometry) {
        into.setBindGroup(0, ctx.bindings(ctx.surfaceLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.noList, ...ctx.positionsOf(item), ctx.vertexBuffer(item)]), [offset]);
        // Only the cells near home, as the copies' rows are (`gpu/near-rows.ts`); the vertex stage still leaves a far triangle.
        const ranges = nearOnly.size && item.farLod ? item.cellRanges?.filter((range) => !range.index.some((at) => Math.abs(at) > NEAR_REACH)) : undefined;
        ctx.hulls.draw(into, item, ranges);
        return;
      }
      if (item.kind === "arrows") {
        into.setBindGroup(0, ctx.bindings(ctx.arrowLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(item.rows), ...ctx.positionsOf(item),
          ctx.mirror(item.material.uniforms.vectorRows.value as Texture)]), [offset]);
        into.draw(4, item.count);
        return;
      }
      const near = nearOnly.get(item);
      into.setBindGroup(0, item.kind !== "badges" ? drawFor(n, near?.list ?? ctx.looks.orderOf(item) ?? ctx.noList) : ctx.bindCache.groupOf(ctx.badgeLayout, [ctx.frameBuffer,
        { buffer: ctx.groupBuffer, size: GROUP_SIZE }, ctx.mirror(item.rows), ...ctx.positionsOf(item),
        ctx.bindCache.viewOf(ctx.atlasOf(item.material.uniforms.atlas.value as Texture)), ctx.atlasSampler]), [offset]);
      if (near) into.drawIndirect(near.args, 0);
      else into.draw(4, item.count);
    };
    // (0) Every row's shape in its mesh's own space, again only where the positions or the uniforms it reads moved.
    const stale = shapeStaleRows(ctx, encoder, live, stampsFor("shapes"));
    // (0b) The edged parts' widened silhouettes alone, into the parts depth an edge_through="parts" border is cut by.
    writePartsDepth(ctx, encoder, live, viewport, frameTargets, (n) => drawFor(n, ctx.noList, 0, true));
    // (0c) The atoms the splat pass draws, into the targets cleared for them, before every other draw.
    const splats = live.filter(({ item }) => splatted.has(item));
    lastSplatted = splatItems(ctx, encoder, view, splats, () => pass("resolve", true, false), depthFormat, stampsFor("splat"));
    const cleared = splats.length > 0;
    const indices = live.map((_, n) => n).filter((n) => !live[n].item.partsWriter && (live[n].item.kind !== "density" || ctx.density!.isContour));
    const opaque = indices.filter((n) => !live[n].item.material.transparent);
    // A one-layer group (`layered`) draws its depth, then its nearest surface's colour, after the opaque items; the other translucent items follow.
    const layeredAll = indices.filter((n) => live[n].item.layered);
    const layerCulled = whole ? [] : layeredAll;
    const transparent = indices.filter((n) => live[n].item.material.transparent && !live[n].item.layered);
    const drawLayer = (into: GPURenderPassEncoder) => {
      for (const n of layeredAll) everyRow(into, n, "depth");
      for (const n of layeredAll) everyRow(into, n, "colour");
    };
    const cullingPass = (kept: Map<number, Kept>, name: "cull" | "layer-cull") => {
      const culling = encoder.beginComputePass({ timestampWrites: stampsFor(name) });
      ctx.looks.bind(culling);
      for (const [n, one] of kept) ctx.cullItem(culling, live[n].item, live[n].offset, live[n].held as Held, one, 1 - one.side, frameTargets.pyramid, frameTargets.levels);
      culling.end();
    };
    const pyramidPass = (name: "pyramid" | "layer-pyramid") => encodePyramid(ctx, encoder, frameTargets, stampsFor(name));
    /**
     * The one-layer groups culled as the opaque ones are, against the opaque depth and their own: last frame's kept
     * rows' depth, a pyramid, the test, then the fresh rows' depth and every kept row's colour. Returns the pass it
     * leaves open.
     */
    const layerRound = (): GPURenderPassEncoder => {
      const kept = new Map(layerCulled.map((n) => [n, ctx.keptFor(live[n].item, live[n].held as Held)]));
      for (const [n, one] of kept) {
        if (again) one.side = one.drewFrom;
        one.drewFrom = one.side;
        lastCulled.push({ kind: live[n].item.kind, total: live[n].item.count, counts: one.counts });
      }
      const seeds = pass("layer-seeds", false, false);
      for (const [n, one] of kept) {
        seeds.setPipeline(ctx.pipelineFor(live[n].item, depthFormat, "depth"));
        seeds.setStencilReference(live[n].item.material.stencilRef);
        seeds.setBindGroup(0, drawFor(n, one.list, one.side * one.stride), [live[n].offset]);
        seeds.drawIndirect(one.args[one.side], 0);
      }
      seeds.end();
      pyramidPass("layer-pyramid");
      cullingPass(kept, "layer-cull");
      for (const one of kept.values()) {
        encoder.copyBufferToBuffer(one.counts, 4, one.args[1 - one.side], 4, 4);
        encoder.copyBufferToBuffer(one.counts, 8, one.freshArgs, 4, 4);
      }
      const drawn = pass("layer", false, !regionItems.length);
      for (const [n, one] of kept) {
        drawn.setPipeline(ctx.pipelineFor(live[n].item, depthFormat, "depth"));
        drawn.setStencilReference(live[n].item.material.stencilRef);
        drawn.setBindGroup(0, drawFor(n, one.list, 2 * one.stride), [live[n].offset]);
        drawn.drawIndirect(one.freshArgs, 0);
        one.side = 1 - one.side;
      }
      for (const [n, one] of kept) {
        drawn.setPipeline(ctx.pipelineFor(live[n].item, depthFormat, "colour"));
        drawn.setStencilReference(live[n].item.material.stencilRef);
        drawn.setBindGroup(0, drawFor(n, one.list, one.side * one.stride), [live[n].offset]);
        drawn.drawIndirect(one.args[one.side], 0);
      }
      return drawn;
    };
    /** After the opaque items and before the translucent ones: the far copies as one volume, on a moving frame drawn smaller. */
    const farVolume = (open: GPURenderPassEncoder): GPURenderPassEncoder => {
      if (!marchesFar) return open;
      ctx.farVolume ??= new FarVolume(ctx);
      // The pass open is the frame's last unless regions follow, and draws into the canvas then, as its successor must.
      const last = !regionItems.length;
      return ctx.farVolume.composite(encoder, open, items, view, depth, ctx.samples === 1 || last || hasDensity ? resolve : ctx.bindCache.viewOf(colour), () => pass("drawn", false, last, false));
    };
    /** After the opaque items and the far volume: the outline and occlusion over the frame's colour, then a pass for the rest. */
    const withEffects = (open: GPURenderPassEncoder): GPURenderPassEncoder => {
      if (!effectsPending) return open;
      effectsPending = false;
      // The translucent items after the stage are a pass of their own, timed so a frame's total holds them.
      lastRan.push("translucent");
      return ctx.effects.apply(encoder, open, view, depth, ctx.samples === 1 ? resolve : ctx.bindCache.viewOf(colour), stampsFor,
        () => pass("translucent", false, !regionItems.length));
    };
    /** After the opaque items: the one-layer groups, in the pass open or in a round of their own. */
    const afterOpaque = (open: GPURenderPassEncoder): GPURenderPassEncoder => {
      if (!layerCulled.length) { drawLayer(open); return open; }
      open.end();
      return layerRound();
    };
    const regionStart = regionItems.length ? transparent.findIndex(n => live[n].item.kind === "regions") : -1;
    const translucent = regionStart < 0 ? transparent : transparent.slice(0, regionStart);
    const afterRegions = regionStart < 0 ? [] : transparent.slice(regionStart);
    const culled = whole ? [] : opaque.filter((n) => live[n].item.culled);
    lastRan = ranPasses(ctx, view, { blended: Boolean(blended), points: pointing.length > 0, shapes: stale.length > 0, splat: cleared,
      culled: culled.length > 0, records: culled.some((n) => ctx.listedShapes.qualifies(live[n].item)), layerCulled: layerCulled.length > 0, hasDensity, fuseDensity, marchesFar, effectsOn, hasSurface: Boolean(hasSurface) });
    const finishRegions = () => {
      if (regionItems.length) lastRan.push(...drawRegions(ctx, encoder, live, afterRegions, pass, everyRow));
    };
    if (!culled.length) lastCulled = [];
    if (!culled.length) {
      let drawn = pass("drawn", !cleared, !regionItems.length && !layerCulled.length);
      for (const n of opaque) everyRow(drawn, n);
      covered(drawn);
      if (hasDensity && ctx.density!.needsSnapshot) { drawn.end(); ctx.density!.snapshot(encoder, depth); drawn = pass("density-underlay", false, false); }
      drawn = afterOpaque(drawn);
      drawn = farVolume(drawn);
    drawn = withEffects(drawn);
      for (const n of translucent) everyRow(drawn, n);
      if (fuseDensity) ctx.density!.compositeInto(drawn, depthFormat);
      drawn.end();
      finishRegions();
      if (hasDensity && !fuseDensity) ctx.density!.finish(encoder, colour, resolve);
      return;
    }
    const kept = new Map(culled.map((n) => [n, ctx.keptFor(live[n].item, live[n].held as Held)]));
    lastCulled = [...kept].map(([n, one]) => ({ kind: live[n].item.kind, total: live[n].item.count, counts: one.counts, listing: one.listing?.listing }));
    for (const one of kept.values()) {
      if (again) one.side = one.drewFrom;
      one.drewFrom = one.side;
    }
    const firstCulled = opaque.indexOf(culled[0]);
    // Each listed row's record, for the quads to read (`gpu/listed-shapes.ts`): last frame's kept rows, then the fresh ones.
    const listed = [...kept].filter(([n]) => ctx.listedShapes.qualifies(live[n].item)).map(([n, one]) => ({ item: live[n].item, offset: live[n].offset, held: live[n].held as Held, kept: one }));
    ctx.listedShapes.encode(encoder, listed, "kept", stampsFor("seed-shapes"));
    // (1) What each culled item kept last frame, at this frame's camera and positions, and the opaque items before them.
    const seeds = pass("seeds", !cleared, false);
    opaque.forEach((n, at) => {
      const one = kept.get(n);
      if (!one) {
        if (at < firstCulled) everyRow(seeds, n);
        return;
      }
      seeds.setPipeline(ctx.pipelineFor(live[n].item, depthFormat));
      seeds.setStencilReference(live[n].item.material.stencilRef);
      seeds.setBindGroup(0, drawFor(n, one.list, one.side * one.stride), [live[n].offset]);
      seeds.drawIndirect(one.args[one.side], 0);
    });
    seeds.end();
    // (2) The farthest depth of every pixel's samples, then of every 2x2 block of the level below.
    pyramidPass("pyramid");
    // (3) Every culled row against it: the kept rows listed in row order for the next frame, those not kept last frame apart.
    // A splatted mesh's rows are culled from the splat pass's list of its quad rows, its flags for this frame cleared first.
    const listedAt = (n: number) => (lastSplatted.length && ctx.splatter ? splats.indexOf(live[n]) : -1);
    for (const [n, one] of kept) {
      if (listedAt(n) < 0) continue;
      const half = Math.ceil(one.count / BLOCK) * (BLOCK / 32) * 4;
      encoder.clearBuffer(one.flags, (1 - one.side) * half, half);
    }
    const culling = encoder.beginComputePass({ timestampWrites: stampsFor("cull") });
    ctx.looks.bind(culling);
    for (const [n, one] of kept) {
      const next = 1 - one.side;
      const job = listedAt(n);
      if (ctx.splatter && job >= 0) {
        ctx.splatter.culler.cull(culling, { offset: live[n].offset, groupSize: GROUP_SIZE, splatted: ctx.splatter.counts[job], ...ctx.splatter.listed[job],
          culling: [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(live[n].item.rows), (live[n].held as Held).shapes, frameTargets.pyramid,
            one.flags, one.list, one.blocks, one.counts, frameTargets.levels, one.cull[next]] });
        continue;
      }
      ctx.cullItem(culling, live[n].item, live[n].offset, live[n].held as Held, one, next, frameTargets.pyramid, frameTargets.levels);
    }
    culling.end();
    for (const one of kept.values()) {
      encoder.copyBufferToBuffer(one.counts, 4, one.args[1 - one.side], 4, 4);
      encoder.copyBufferToBuffer(one.counts, 8, one.freshArgs, 4, 4);
    }
    ctx.listedShapes.encode(encoder, listed, "fresh", stampsFor("fresh-shapes"));
    // The translucent hulls' triangles against the same pyramid, unless only the cells near home are drawn.
    const hulls = translucent.filter((n) => !(nearOnly.size && live[n].item.farLod) && !marchesFar).map((n) => live[n]);
    if (ctx.hulls.cull(encoder, hulls, frameTargets.pyramid, frameTargets.levels, stampsFor("hulls"))) lastRan.splice(lastRan.indexOf("drawn"), 0, "hulls");
    // (4) Over (1), in order, the rows kept now that it did not draw and the opaque items after the first culled one;
    // then everything translucent.
    let drawn = pass("drawn", false, !regionItems.length && !layerCulled.length);
    opaque.forEach((n, at) => {
      const one = kept.get(n);
      if (!one) {
        if (at > firstCulled) everyRow(drawn, n);
        return;
      }
      const next = 1 - one.side;
      drawn.setPipeline(ctx.pipelineFor(live[n].item, depthFormat));
      drawn.setStencilReference(live[n].item.material.stencilRef);
      drawn.setBindGroup(0, drawFor(n, one.list, 2 * one.stride), [live[n].offset]);
      drawn.drawIndirect(one.freshArgs, 0);
      one.side = next;
    });
    covered(drawn);
    if (hasDensity && ctx.density!.needsSnapshot) { drawn.end(); ctx.density!.snapshot(encoder, depth); drawn = pass("density-underlay", false, false); }
    drawn = afterOpaque(drawn);
    drawn = farVolume(drawn);
    drawn = withEffects(drawn);
    for (const n of translucent) everyRow(drawn, n);
    if (fuseDensity) ctx.density!.compositeInto(drawn, depthFormat);
    drawn.end();
    finishRegions();
    if (hasDensity && !fuseDensity) ctx.density!.finish(encoder, colour, resolve);
  };
return {
    last: { enumerable: true, get: () => last, set: (value: DrawerContext["last"]) => { last = value; } },
    pointsPending: { enumerable: true, get: () => pointsPending, set: (value: DrawerContext["pointsPending"]) => { pointsPending = value; } },
    lastRan: { enumerable: true, get: () => lastRan, set: (value: DrawerContext["lastRan"]) => { lastRan = value; } },
    lastCulled: { enumerable: true, get: () => lastCulled, set: (value: DrawerContext["lastCulled"]) => { lastCulled = value; } },
    lastSplatted: { enumerable: true, get: () => lastSplatted, set: (value: DrawerContext["lastSplatted"]) => { lastSplatted = value; } },
    PASSES: { enumerable: true, get: () => PASSES },
    stamps: { enumerable: true, get: () => stamps },
    stampsResolved: { enumerable: true, get: () => stampsResolved },
    stamping: { enumerable: true, get: () => stamping, set: (value: DrawerContext["stamping"]) => { stamping = value; } },
    stampsFor: { enumerable: true, get: () => stampsFor },
    encode: { enumerable: true, get: () => encode }
};
}
