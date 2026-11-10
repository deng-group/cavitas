import { DensitySurfaces } from "./density";
import { htmlBoot } from "../../state/html-boot";


import { type Texture } from "three";
import { splatPlan } from "./splat";
import { type PointsFrame } from "../points/frame";
import type { PointsShown } from "../points/scene";
import { BLOCK, GROUP_BYTES, GROUP_SIZE } from "./shaders";
import { Item, FrameView, drawnSize, SAMPLES, Held, DrawerContext } from "./drawer-context";
import { PASSES, type PointStamps } from "./pass-timing";
import { boundAudit, profilePoints, profileWordStats } from "../points/kernels";
export function drawerEncode(ctx: DrawerContext) {

  let last: { items: readonly Item[]; view: FrameView } | null = null;

  let pointsPending = false;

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
    // At one sample nothing is culled, and the groups' uniforms must say so too (`listed` 0), whoever asks.
    whole ||= SAMPLES === 1;
    // A few hundred framework rows cost less than a full-resolution depth pyramid and two extra passes.
    // Drawing them whole is exact, and leaves the region march and its composite in one tile render pass.
    whole ||= items.some(item => item.kind === "regions" || item.kind === "density") && items.reduce((sum, item) => sum + (item.culled ? item.count : 0), 0) < 4096;
    ctx.keepOnly(items);
    const pointed = items.filter((item) => item.points);
    const points = pointed.length ? ctx.pointerFor() : null;
    points?.keepOnly(new Set(pointed.map((item) => (item.points as PointsShown).source)));
    const splatting = splatPlan(items.filter((item) => item.count > 0), Boolean(view.tile));
    let splatBase = 0;
    const splatted = new Map(splatting.map((item) => [item, (splatBase += item.count) - item.count]));
    ctx.writeUniforms(items, view, whole, splatted);
    const hasDensity = items.some(item => item.kind === "density");
    if (hasDensity) {
      ctx.density ??= new DensitySurfaces(ctx);
      ctx.density.prepare(items, view);
    } else if (ctx.density) { ctx.density.dispose(); ctx.density = null; }
    const depthFormat = ctx.depthFormatOf(items);
    ctx.regions.prepare(items, view, depthFormat);
    // Opt-in diagnostic splits measure each draw at the cost of extra multisample store/load cycles.
    const regionItems = htmlBoot("__CAVITAS_REGION_PASSES__") === true || ctx.regions.streamed ? items.filter(item => item.kind === "regions") : [];
    const fuseDensity = hasDensity && ctx.density!.reusesSurface && !regionItems.length;
    const needsCulling = !whole && items.some(item => item.culled);
    const transient = (!hasDensity || ctx.density!.isContour) && !needsCulling && !splatting.length && !regionItems.length && htmlBoot("__CAVITAS_TRANSIENT__") !== false;
    const frameTargets = ctx.targetsFor(...drawnSize(view), depthFormat, needsCulling, transient);
    const { colour, depth } = frameTargets;
    const hasSurface = ctx.regions.surface(encoder);
    ctx.density?.surface(encoder);

    const [r, g, b, a] = view.background;
    const pass = (name: "resolve" | "seeds" | "drawn" | "region-fill" | "region-edge" | "density-underlay", first: boolean, last: boolean, stamped = true) => { last &&= !(hasDensity && !ctx.density!.isContour && !fuseDensity); return encoder.beginRenderPass({
      colorAttachments: [SAMPLES === 1
        ? { view: last || hasDensity ? resolve : colour.createView(), loadOp: first ? "clear" : "load", storeOp: "store", clearValue: { r: r * a, g: g * a, b: b * a, a } }
        : { view: colour.createView(), resolveTarget: last ? resolve : undefined,
          loadOp: first ? "clear" : "load", storeOp: last ? "discard" : "store", clearValue: { r: r * a, g: g * a, b: b * a, a } }],
      depthStencilAttachment: { view: depth.createView(), depthLoadOp: first ? "clear" : "load", depthStoreOp: last ? "discard" : "store",
        depthClearValue: 1,
        ...(depthFormat === ctx.STENCILLED ? { stencilLoadOp: first ? "clear" : "load", stencilStoreOp: last ? "discard" : "store", stencilClearValue: 0 } : {}) },
      timestampWrites: stamped ? stampsFor(name) : undefined,
    }); };
    const live = items.filter((item) => item.count > 0).map((item) => ({
      item, offset: items.indexOf(item) * GROUP_BYTES, held: item.kind === "atoms" || item.kind === "bonds" ? ctx.heldFor(item) : null,
    }));
    const pointsFrame = (n: number): PointsFrame => ({
      shown: live[n].item.points as PointsShown, material: live[n].item.material, projection: view.projection, modelView: live[n].item.modelView,
      size: [view.width, view.height], tile: view.tile ?? { left: 0, top: 0, width: view.width, height: view.height },
      frame: ctx.frameBuffer, group: ctx.groupBuffer, groupOffset: live[n].offset, groupSize: GROUP_SIZE, depthFormat,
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
    };
    const drawFor = (n: number, list: GPUBuffer, at = 0, forParts = false) => ctx.device.createBindGroup({ layout: ctx.drawLayout, entries: [
      { binding: 0, resource: { buffer: ctx.frameBuffer } },
      { binding: 1, resource: { buffer: ctx.groupBuffer, size: GROUP_SIZE } },
      { binding: 2, resource: { buffer: ctx.mirror(live[n].item.rows) } },
      { binding: 3, resource: { buffer: (live[n].held as Held).shapes } },
      { binding: 4, resource: list === ctx.noList ? { buffer: list } : { buffer: list, offset: at * 4, size: Math.max(16, live[n].item.count * 4) } },
      { binding: 5, resource: { buffer: ctx.mirror(live[n].item.material.uniforms.sectorRows?.value as Texture | null) } },
      { binding: 6, resource: (forParts || !frameTargets.parts ? ctx.noParts : frameTargets.parts).createView() },
      ...ctx.positionsOf(live[n].item).map((buffer, slot) => ({ binding: 7 + slot, resource: { buffer } })),
    ] });
    const everyRow = (into: GPURenderPassEncoder, n: number) => {
      const { item, offset } = live[n];
      if (item.kind === "density") { ctx.density!.contours(into, depthFormat); return; }
      if (item.kind === "regions") { ctx.regions.fill(into, item); return; }
      if (item.kind === "region-edge") { ctx.regions.edge(into); return; }
      into.setScissorRect(0, 0, ...drawnSize(view));
      if (item.points) {
        points?.draw(into, pointsFrame(n));
        return;
      }
      into.setPipeline(ctx.pipelineFor(item, depthFormat));
      into.setStencilReference(item.material.stencilRef);
      if (item.geometry) {
        into.setBindGroup(0, ctx.bindings(ctx.surfaceLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.noList, ...ctx.positionsOf(item), ctx.vertexBuffer(item)]), [offset]);
        into.draw(item.count);
        return;
      }
      into.setBindGroup(0, item.kind !== "badges" ? drawFor(n, ctx.noList) : ctx.device.createBindGroup({ layout: ctx.badgeLayout, entries: [
        ...[ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(item.rows), ...ctx.positionsOf(item)].map((buffer, binding) =>
          ({ binding, resource: binding === 1 ? { buffer, size: GROUP_SIZE } : { buffer } })),
        { binding: 7, resource: ctx.atlasOf(item.material.uniforms.atlas.value as Texture).createView() },
        { binding: 8, resource: ctx.atlasSampler },
      ] }), [offset]);
      into.draw(4, item.count);
    };
    // (0) Every row's shape in its mesh's own space, again only where the positions or the uniforms it reads moved.
    const stale = live.filter(({ item, held }) => held && held.shapedFor !== ctx.shapedFrom(item));
    if (stale.length) {
      const shaping = encoder.beginComputePass({ timestampWrites: stampsFor("shapes") });
      shaping.setPipeline(ctx.shapeAll);
      for (const { item, offset, held } of stale) {
        if (!held) continue;
        held.shapedFor = ctx.shapedFrom(item);
        shaping.setBindGroup(0, ctx.bindings(ctx.shapeLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(item.rows), ...ctx.positionsOf(item), held.shapes, held.batch, held.bounds]),
          [offset]);
        shaping.dispatchWorkgroups(...ctx.workgroups(item.count));
      }
      shaping.end();
    }
    // (0b) The edged parts' widened silhouettes alone, into the parts depth an edge_through="parts" border is cut by.
    const writing = live.map((_, n) => n).filter((n) => live[n].item.partsWriter);
    if (writing.length) {
      frameTargets.parts ??= ctx.device.createTexture({ size: drawnSize(view), format: "depth32float",
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      const parts = encoder.beginRenderPass({ colorAttachments: [], depthStencilAttachment: {
        view: frameTargets.parts!.createView(), depthLoadOp: "clear", depthStoreOp: "store", depthClearValue: 1 } });
      for (const n of writing) {
        parts.setPipeline(ctx.writerFor(live[n].item));
        parts.setBindGroup(0, drawFor(n, ctx.noList, 0, true), [live[n].offset]);
        parts.draw(4, live[n].item.count);
      }
      parts.end();
    }
    // (0c) The atoms the splat pass draws, into the targets cleared for them, before every other draw.
    const splats = live.filter(({ item }) => splatted.has(item));
    if (ctx.splatter && splats.length) {
      ctx.splatter.run(encoder, drawnSize(view), splats.map(({ item, offset, held }) => ({ offset, count: item.count, rows: ctx.mirror(item.rows),
        shapes: (held as Held).shapes, batch: (held as Held).batch, positions: ctx.positionsOf(item) })),
      { frame: ctx.frameBuffer, group: ctx.groupBuffer, groupSize: GROUP_SIZE },
      () => pass("resolve", true, false), depthFormat, stampsFor("splat"));
    }
    lastSplatted = ctx.splatter && splats.length ? ctx.splatter.counts.slice(0, splats.length) : [];
    const cleared = splats.length > 0;
    const indices = live.map((_, n) => n).filter((n) => !live[n].item.partsWriter && (live[n].item.kind !== "density" || ctx.density!.isContour));
    const opaque = indices.filter((n) => !live[n].item.material.transparent);
    const transparent = indices.filter((n) => live[n].item.material.transparent);
    const regionStart = regionItems.length ? transparent.findIndex(n => live[n].item.kind === "regions") : -1;
    const translucent = regionStart < 0 ? transparent : transparent.slice(0, regionStart);
    const afterRegions = regionStart < 0 ? [] : transparent.slice(regionStart);
    const culled = whole ? [] : opaque.filter((n) => live[n].item.culled);
    lastRan = [...(pointing.length ? ["points"] : []), ...(stale.length ? ["shapes"] : []), ...(cleared ? ["splat", "resolve"] : []),
      ...(culled.length ? ["seeds", "pyramid", "cull", "drawn"] : ["drawn"])];
    if (hasDensity) lastRan.push(...(ctx.density!.needsSnapshot ? ["density-depth", "density-underlay"] : []), ...(ctx.density!.buildsSurface ? ["density-surface"] : []), ...(ctx.density!.isContour || fuseDensity ? [] : ["density-overlay"]));
    if (hasSurface) lastRan.unshift("region-surface", ...(ctx.regions.computesEdges ? ["region-edge-compute"] : []));
    const finishRegions = () => {
      if (!regionItems.length) return;
      if (ctx.regions.streamed) {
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
        edge.end(); lastRan.push("region-surface", "region-edge");
        return;
      }
      const fill = pass("region-fill", false, !ctx.regions.hasOutline);
      const edgeAt = afterRegions.findIndex(n => live[n].item.kind === "region-edge");
      for (const n of edgeAt < 0 ? afterRegions : afterRegions.slice(0, edgeAt)) everyRow(fill, n);
      fill.end();
      lastRan.push("region-fill");
      if (ctx.regions.hasOutline) {
        const edge = pass("region-edge", false, true);
        for (const n of afterRegions.slice(edgeAt)) everyRow(edge, n);
        edge.end();
        lastRan.push("region-edge");
      }
    };
    if (!culled.length) lastCulled = [];
    if (!culled.length) {
      let drawn = pass("drawn", !cleared, !regionItems.length);
      for (const n of opaque) everyRow(drawn, n);
      covered(drawn);
      if (hasDensity && ctx.density!.needsSnapshot) { drawn.end(); ctx.density!.snapshot(encoder, depth); drawn = pass("density-underlay", false, false); }
      for (const n of translucent) everyRow(drawn, n);
      if (fuseDensity) ctx.density!.compositeInto(drawn, depthFormat);
      drawn.end();
      finishRegions();
      if (!fuseDensity) ctx.density?.finish(encoder, colour, resolve);
      return;
    }
    const kept = new Map(culled.map((n) => [n, ctx.keptFor(live[n].item, live[n].held as Held)]));
    lastCulled = [...kept].map(([n, one]) => ({ kind: live[n].item.kind, total: live[n].item.count, counts: one.counts }));
    for (const one of kept.values()) {
      if (again) one.side = one.drewFrom;
      one.drewFrom = one.side;
    }
    const firstCulled = opaque.indexOf(culled[0]);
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
    const pyramid = encoder.beginComputePass({ timestampWrites: stampsFor("pyramid") });
    frameTargets.sizes.forEach(([w, h], level) => {
      pyramid.setPipeline(level === 0 ? ctx.firstLevel : ctx.nextLevel);
      pyramid.setBindGroup(0, frameTargets.steps[level]);
      pyramid.dispatchWorkgroups(Math.ceil(w / 16), Math.ceil(h / 16));
    });
    pyramid.end();
    // (3) Every culled row against it: the kept rows listed in row order for the next frame, those not kept last frame apart.
    // A splatted mesh's rows are culled from the splat pass's list of its quad rows, its flags for this frame cleared first.
    const listedAt = (n: number) => (lastSplatted.length ? splats.indexOf(live[n]) : -1);
    for (const [n, one] of kept) {
      if (listedAt(n) < 0) continue;
      const half = Math.ceil(one.count / BLOCK) * (BLOCK / 32) * 4;
      encoder.clearBuffer(one.flags, (1 - one.side) * half, half);
    }
    const culling = encoder.beginComputePass({ timestampWrites: stampsFor("cull") });
    for (const [n, one] of kept) {
      const next = 1 - one.side;
      const job = listedAt(n);
      if (ctx.splatter && job >= 0) {
        ctx.splatter.culler.cull(culling, { offset: live[n].offset, groupSize: GROUP_SIZE, splatted: ctx.splatter.counts[job], ...ctx.splatter.listed[job],
          culling: [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(live[n].item.rows), (live[n].held as Held).shapes, frameTargets.pyramid,
            one.flags, one.list, one.blocks, one.counts, frameTargets.levels, one.cull[next]] });
        continue;
      }
      culling.setBindGroup(0, ctx.bindings(ctx.cullLayout, [ctx.frameBuffer, ctx.groupBuffer, ctx.mirror(live[n].item.rows), (live[n].held as Held).shapes, frameTargets.pyramid,
        one.flags, one.list, one.blocks, one.counts, frameTargets.levels, one.cull[next], (live[n].held as Held).bounds]), [live[n].offset]);
      culling.setPipeline(ctx.test);
      culling.dispatchWorkgroups(...ctx.workgroups(live[n].item.count));
      culling.setPipeline(ctx.scan);
      culling.dispatchWorkgroups(1);
      culling.setPipeline(ctx.scatter);
      culling.dispatchWorkgroups(...ctx.workgroups(live[n].item.count));
    }
    culling.end();
    for (const one of kept.values()) {
      encoder.copyBufferToBuffer(one.counts, 4, one.args[1 - one.side], 4, 4);
      encoder.copyBufferToBuffer(one.counts, 8, one.freshArgs, 4, 4);
    }
    // (4) Over (1), in order, the rows kept now that it did not draw and the opaque items after the first culled one;
    // then everything translucent.
    let drawn = pass("drawn", false, !regionItems.length);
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
    for (const n of translucent) everyRow(drawn, n);
    if (fuseDensity) ctx.density!.compositeInto(drawn, depthFormat);
    drawn.end();
    finishRegions();
    if (!fuseDensity) ctx.density?.finish(encoder, colour, resolve);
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
