import { letGoRows } from "../gl/instances";
import type { DataTexture } from "three";
import { restoreReleased } from "./rows-restore";
import { numberPassFor } from "./number-pass";
import { restingFor } from "./drawer-rest";
import { recordWork } from "../../lib/probe";
import type { Drawer } from "./drawer-context";
import { passMilliseconds } from "./pass-timing";


import { drawnSize, Timing, DrawerContext, type Item } from "./drawer-context";
export function drawerHandle(ctx: DrawerContext): Drawer {
  let disposed = false;
  let finishedIn: number | null = null;
  const resting = restingFor(ctx, () => finishedIn);
  /** The restore in flight, which a second ask waits for rather than reading the card again. */
  let restoring: Promise<void> | null = null;
  const restore = (): Promise<void> => (restoring ??= restoreReleased(ctx).finally(() => (restoring = null)));

  const mirrorsNow = (items: readonly Item[]): boolean => {
    if (ctx.mirrorsReady(items)) return true;
    ctx.sendNow();
    return ctx.mirrorsReady(items);
  };

  return {
    canvas: ctx.canvas,
    get finishedIn() {
      return finishedIn;
    },
    get filling() {
      return ctx.density?.filling ?? false;
    },
    get card() {
      return ctx.adapter?.info;
    },
    get error() {
      return ctx.error;
    },
    get pointsPending() {
      return ctx.pointsPending;
    },
    get pointsPlayed() {
      return ctx.pointer?.played ?? null;
    },
    lose() {
      ctx.device.destroy();
    },
    draw(items, view, whole = false, timed) {
      // A tile is drawn whole: what culling keeps is measured on the frame the screen shows.
      whole ||= Boolean(view.tile);
      ctx.last = { items, view };
      resting.drawn();
      const encoder = ctx.device.createCommandEncoder();
      ctx.uploaded = 0;
      const shouldTime = Boolean(timed);
      ctx.stamping = shouldTime;
      ctx.presentFrame(items, view, whole, encoder);
      ctx.stamping = false;
      const bytes = 16 * ctx.PASSES.length;
      const counted = ctx.lastCulled;
      const splatCounts = ctx.lastSplatted;
      const tallied = counted.length + splatCounts.length;
      const pointCounts = ctx.lastPointWrites;
      const measurement = ctx.lastPointMeasurement;
      const pointWriter = measurement ?? undefined;
      const finish = (time: Timing) => timed?.(time);
      const listedAt = bytes + 16 * (tallied + (pointCounts ? 2 : 0));
      const readBack = shouldTime ? ctx.device.createBuffer({ size: listedAt + 16 * Math.max(1, counted.length), usage: ctx.U.MAP_READ | ctx.U.COPY_DST }) : null;
      if (readBack && ctx.stamps && ctx.stampsResolved) {
        encoder.resolveQuerySet(ctx.stamps, 0, 2 * ctx.PASSES.length, ctx.stampsResolved, 0);
        encoder.copyBufferToBuffer(ctx.stampsResolved, 0, readBack, 0, bytes);
      }
      if (readBack) counted.forEach((one, at) => encoder.copyBufferToBuffer(one.counts, 0, readBack, bytes + 16 * at, 16));
      if (readBack) splatCounts.forEach((buffer, at) => encoder.copyBufferToBuffer(buffer, 0, readBack, bytes + 16 * (counted.length + at), 16));
      if (readBack && pointCounts) encoder.copyBufferToBuffer(pointCounts, 0, readBack, bytes + 16 * tallied, 32);
      // A block-culled group's listing tally: the blocks its block test listed this frame (`gpu/cull-blocks.ts`).
      if (readBack) counted.forEach((one, at) => { if (one.listing) encoder.copyBufferToBuffer(one.listing, 0, readBack, listedAt + 16 * at, 16); });
      const submitted = performance.now();
      const scene = !ctx.bandOnly;
      ctx.device.queue.submit([encoder.finish()]);
      ctx.departed();
      // Every frame that draws the scene reaches the governor, a band of a resting density's included: a moving frame drawn
      // whole marches a band, and kept from the governor it left the governor no cost to step down on, so a motion stayed
      // whole. A band drawn alone over the kept scene costs a fraction of a frame, and read as one it started the next
      // motion whole on a slow card.
      void ctx.device.queue.onSubmittedWorkDone().then(() => { if (scene) finishedIn = performance.now() - submitted; }, () => undefined);
      if (!shouldTime || !readBack) return;
      const ran = ctx.lastRan;
      const sent = ctx.uploaded;
      void readBack.mapAsync(GPUMapMode.READ).then(() => {
        if (disposed) { readBack.destroy(); return; }
        const mapped = readBack.getMappedRange();
        const stamp = new BigUint64Array(mapped.slice(0, bytes));
        const tallies = new Uint32Array(mapped.slice(bytes, listedAt));
        const listings = new Uint32Array(mapped.slice(listedAt));
        readBack.unmap();
        readBack.destroy();
        const rows: Timing["rows"] = {};
        counted.forEach((one, at) => {
          const tally = (rows[one.kind] ??= { total: 0, kept: 0, fresh: 0 });
          tally.total += one.total;
          tally.kept += tallies[at * 4 + 1];
          tally.fresh += tallies[at * 4 + 2];
          if (one.listing) tally.listed = (tally.listed ?? 0) + listings[at * 4 + 1];
        });
        let splattedRows = 0;
        splatCounts.forEach((_, at) => (splattedRows += tallies[(counted.length + at) * 4]));
        const mixed = splatCounts.length ? tallies[counted.length * 4 + 3] : 0;
        const pointWrites = pointCounts ? { attempts: tallies[tallied * 4 + 3], updates: tallies[tallied * 4 + 7] } : undefined;
        if (!ctx.stamps) {
          finish({ ms: performance.now() - submitted, passes: {}, pointWrites, pointWriter, uploaded: sent, rows, splatted: splattedRows, mixed, subpixels: ctx.splatter?.subpixels ?? 0 });
          return;
        }
        const passes = passMilliseconds(stamp, ran);
        const first = ctx.PASSES.indexOf(ran[0] as (typeof ctx.PASSES)[number]) * 2;
        const end = ctx.PASSES.indexOf(ran[ran.length - 1] as (typeof ctx.PASSES)[number]) * 2 + 1;
        finish({ ms: Number(stamp[end] - stamp[first]) / 1e6, passes, pointWrites, pointWriter, uploaded: sent, rows, splatted: splattedRows, mixed, subpixels: ctx.splatter?.subpixels ?? 0 });
      }, () => readBack.destroy());
    },
    async numberAt(x, y, matrix) {
      if (!ctx.last || ctx.error) return null;
      mirrorsNow(ctx.last.items);
      const { items, view } = ctx.last, { width, height } = view.surface ?? view;
      return (ctx.numbers ??= numberPassFor(ctx)).at(items, { ...view, width, height }, x, y, matrix);
    },
    async capture(whole = false) {
      if (!ctx.last) return null;
      resting.drawn();
      mirrorsNow(ctx.last.items);
      const [width, height] = drawnSize(ctx.last.view);
      const target = ctx.device.createTexture({ size: [width, height], format: ctx.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST });
      const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
      const readBack = ctx.device.createBuffer({ size: bytesPerRow * height, usage: ctx.U.MAP_READ | ctx.U.COPY_DST });
      const encoder = ctx.device.createCommandEncoder();
      ctx.encodeTo(ctx.last.items, { ...ctx.last.view, progressive: false }, target, whole, encoder);
      encoder.copyTextureToBuffer({ texture: target }, { buffer: readBack, bytesPerRow }, [width, height]);
      ctx.device.queue.submit([encoder.finish()]);
      await readBack.mapAsync(GPUMapMode.READ);
      const raw = new Uint8Array(readBack.getMappedRange());
      const pixels = new Uint8Array(width * height * 4);
      const swap = ctx.format === "bgra8unorm";
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const from = y * bytesPerRow + x * 4, to = (y * width + x) * 4;
        pixels[to] = raw[from + (swap ? 2 : 0)];
        pixels[to + 1] = raw[from + 1];
        pixels[to + 2] = raw[from + (swap ? 0 : 2)];
        pixels[to + 3] = raw[from + 3];
      }
      readBack.unmap();
      readBack.destroy();
      target.destroy();
      return { width, height, pixels };
    },
    letGo(rows, alive) {
      for (const texture of ctx.released.keys()) {
        if (alive.has(texture)) continue;
        ctx.mirrored.get(texture)?.buffer.destroy();
        ctx.mirrored.delete(texture);
        ctx.released.delete(texture);
        ctx.rowStore.forget(texture);
      }
      for (const texture of rows) {
        const held = ctx.mirrored.get(texture);
        const image = texture.image as { data: Float32Array };
        if (ctx.released.has(texture) || !image.data.length) continue;
        // Mirrored as they stand, or held by the shared row store (`gpu/row-store.ts`), whose encoding gives them back.
        if (!(held && held.version === texture.version) && !ctx.rowStore.holds(texture)) continue;
        ctx.released.set(texture, image.data.length);
        recordWork("rows let go (MB)", image.data.byteLength / 1048576);
        letGoRows(texture as DataTexture);
      }
    },
    holding(textures) {
      for (const texture of ctx.released.keys()) if (textures.has(texture)) return true;
      return false;
    },
    mirrorsReady(items) {
      return ctx.mirrorsReady(items);
    },
    mirrorsNow,
    rowsSent: (items) => ctx.rowsSent(items),
    stageSlice: (texture, first, count) => !ctx.error && ctx.stagedUpload.slice(texture, first, count),
    restore,
    held() {
      const rows = new Set<unknown>(ctx.last?.items.map((item) => item.rows));
      const sectors = new Set<unknown>(ctx.last?.items.map((item) => item.material.uniforms.sectorRows?.value));
      const bytes: Record<string, number> = {};
      const add = (name: string, size: number) => (bytes[name] = (bytes[name] ?? 0) + size);
      for (const [texture, held] of ctx.mirrored) add(rows.has(texture) ? "rows" : sectors.has(texture) ? "sectors" : "positions", held.buffer.size);
      for (const buffer of ctx.spare) add("positions", buffer.size);
      add("rows", ctx.rowStore.held());
      add("positions", ctx.positionsStage.held());
      add("culling", ctx.blockCuller.held());
      add("upload ring", ctx.stagedUpload.held());
      add("listed shapes", ctx.listedShapes.held());
      for (const held of ctx.packed.values()) add("vertices", held.buffer.size);
      for (const held of ctx.atlases.values()) add("atlases", held.texture.width * held.texture.height * 4);
      for (const held of ctx.heldOf.values()) {
        add("shapes", held.shapes.size + held.bounds.size);
        if (held.kept) add("culling", ctx.keptBuffers(held.kept).reduce((sum, buffer) => sum + buffer.size, 0));
      }
      for (const one of ctx.allTargets) {
        const pixels = one.width * one.height;
        add(one.transient ? "transient colour capacity" : "colour", pixels * one.samples * 4);
        add(one.transient ? "transient depth capacity" : "depth", pixels * one.samples * (one.depthFormat === "depth32float" ? 4 : 8));
        add("pyramid", one.pyramid.size);
        if (one.parts) add("parts", pixels * 4);
      }
      if (ctx.stageBytes) add("stage", ctx.stageBytes);
      for (const [name, size] of Object.entries(ctx.regions.held())) add(name, size);
      for (const [name, size] of Object.entries(ctx.density?.held() ?? {})) add(name, size);
      if (ctx.splatter) add("splat", ctx.splatter.held());
      if (ctx.engineSplatter) add("size bin", ctx.engineSplatter.held());
      add("effects", ctx.effects.held());
      add("atom values", ctx.looks.held());
      add("hull indices", ctx.hulls.held());
      for (const [name, size] of Object.entries(ctx.pointer?.held() ?? {})) add(name, size);
      return bytes;
    },
    dispose() {
      disposed = true;
      resting.stop();
      ctx.keepOnly([]);
      ctx.rowStore.dispose();
      ctx.positionsStage.dispose();
      ctx.blockCuller.dispose();
      ctx.dropTargets();
      ctx.dropStage();
      ctx.bindCache.clear();
      ctx.splatter?.dispose();
      ctx.engineSplatter?.dispose();
      ctx.effects.dispose();
      ctx.looks.dispose();
      ctx.hulls.dispose();
      ctx.pointer?.dispose();
      ctx.regions.dispose();
      ctx.pieces?.dispose();
      ctx.numbers?.dispose();
      ctx.density?.dispose();
      for (const buffer of [ctx.frameBuffer, ctx.groupBuffer, ctx.noList, ctx.noPositions, ctx.stampsResolved]) buffer?.destroy();
      for (const held of ctx.atlases.values()) held.texture.destroy();
      for (const held of ctx.packed.values()) held.buffer.destroy();
      ctx.noParts.destroy();
      ctx.stamps?.destroy();
      ctx.last = null;
      ctx.release();
    },
  };
}
