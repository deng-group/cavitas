import type { Drawer } from "./drawer-context";
import { passMilliseconds } from "./pass-timing";


import { drawnSize, SAMPLES, Timing, DrawerContext } from "./drawer-context";
export function drawerHandle(ctx: DrawerContext): Drawer {
  let disposed = false;

  return {
    canvas: ctx.canvas,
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
      const [width, height] = drawnSize(view);
      if (ctx.canvas.width !== width || ctx.canvas.height !== height) {
        ctx.canvas.width = width;
        ctx.canvas.height = height;
      }
      ctx.last = { items, view };
      const encoder = ctx.device.createCommandEncoder();
      ctx.uploaded = 0;
      const shouldTime = Boolean(timed);
      ctx.stamping = shouldTime;
      ctx.encode(items, view, ctx.context.getCurrentTexture().createView(), whole, encoder);
      ctx.stamping = false;
      const bytes = 16 * ctx.PASSES.length;
      const counted = ctx.lastCulled;
      const splatCounts = ctx.lastSplatted;
      const tallied = counted.length + splatCounts.length;
      const pointCounts = ctx.lastPointWrites;
      const measurement = ctx.lastPointMeasurement;
      const pointWriter = measurement ?? undefined;
      const finish = (time: Timing) => timed?.(time);
      const readBack = shouldTime ? ctx.device.createBuffer({ size: bytes + 16 * Math.max(1, tallied + (pointCounts ? 2 : 0)), usage: ctx.U.MAP_READ | ctx.U.COPY_DST }) : null;
      if (readBack && ctx.stamps && ctx.stampsResolved) {
        encoder.resolveQuerySet(ctx.stamps, 0, 2 * ctx.PASSES.length, ctx.stampsResolved, 0);
        encoder.copyBufferToBuffer(ctx.stampsResolved, 0, readBack, 0, bytes);
      }
      if (readBack) counted.forEach((one, at) => encoder.copyBufferToBuffer(one.counts, 0, readBack, bytes + 16 * at, 16));
      if (readBack) splatCounts.forEach((buffer, at) => encoder.copyBufferToBuffer(buffer, 0, readBack, bytes + 16 * (counted.length + at), 16));
      if (readBack && pointCounts) encoder.copyBufferToBuffer(pointCounts, 0, readBack, bytes + 16 * tallied, 32);
      const submitted = performance.now();
      ctx.device.queue.submit([encoder.finish()]);
      if (!shouldTime || !readBack) return;
      const ran = ctx.lastRan;
      const sent = ctx.uploaded;
      void readBack.mapAsync(GPUMapMode.READ).then(() => {
        if (disposed) { readBack.destroy(); return; }
        const mapped = readBack.getMappedRange();
        const stamp = new BigUint64Array(mapped.slice(0, bytes));
        const tallies = new Uint32Array(mapped.slice(bytes));
        readBack.unmap();
        readBack.destroy();
        const rows: Timing["rows"] = {};
        counted.forEach((one, at) => {
          const tally = (rows[one.kind] ??= { total: 0, kept: 0, fresh: 0 });
          tally.total += one.total;
          tally.kept += tallies[at * 4 + 1];
          tally.fresh += tallies[at * 4 + 2];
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
    async capture(whole = false) {
      if (!ctx.last) return null;
      const [width, height] = drawnSize(ctx.last.view);
      const target = ctx.device.createTexture({ size: [width, height], format: ctx.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
      const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
      const readBack = ctx.device.createBuffer({ size: bytesPerRow * height, usage: ctx.U.MAP_READ | ctx.U.COPY_DST });
      const encoder = ctx.device.createCommandEncoder();
      ctx.encode(ctx.last.items, ctx.last.view, target.createView(), whole, encoder, true);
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
      }
      for (const texture of rows) {
        const held = ctx.mirrored.get(texture);
        const image = texture.image as { data: Float32Array };
        if (!held || held.version !== texture.version || ctx.released.has(texture) || !image.data.length) continue;
        ctx.released.set(texture, image.data.length);
        image.data = ctx.EMPTY;
      }
    },
    holding(textures) {
      for (const texture of ctx.released.keys()) if (textures.has(texture)) return true;
      return false;
    },
    mirrorsReady(items) {
      return ctx.mirrorsReady(items);
    },
    async restore() {
      const waiting = [...ctx.released].map(async ([texture, length]) => {
        const held = ctx.mirrored.get(texture) as { buffer: GPUBuffer };
        const readBack = ctx.device.createBuffer({ size: held.buffer.size, usage: ctx.U.MAP_READ | ctx.U.COPY_DST });
        const encoder = ctx.device.createCommandEncoder();
        encoder.copyBufferToBuffer(held.buffer, 0, readBack, 0, held.buffer.size);
        ctx.device.queue.submit([encoder.finish()]);
        await readBack.mapAsync(GPUMapMode.READ);
        const data = new Float32Array(length);
        data.set(new Float32Array(readBack.getMappedRange(), 0, length));
        readBack.unmap();
        readBack.destroy();
        (texture.image as { data: Float32Array }).data = data;
        ctx.released.delete(texture);
      });
      await Promise.all(waiting);
    },
    held() {
      const rows = new Set<unknown>(ctx.last?.items.map((item) => item.rows));
      const sectors = new Set<unknown>(ctx.last?.items.map((item) => item.material.uniforms.sectorRows?.value));
      const bytes: Record<string, number> = {};
      const add = (name: string, size: number) => (bytes[name] = (bytes[name] ?? 0) + size);
      for (const [texture, held] of ctx.mirrored) add(rows.has(texture) ? "rows" : sectors.has(texture) ? "sectors" : "positions", held.buffer.size);
      for (const buffer of ctx.spare) add("positions", buffer.size);
      for (const held of ctx.packed.values()) add("vertices", held.buffer.size);
      for (const held of ctx.atlases.values()) add("atlases", held.texture.width * held.texture.height * 4);
      for (const held of ctx.heldOf.values()) {
        add("shapes", held.shapes.size + held.bounds.size);
        if (held.kept) add("culling", ctx.keptBuffers(held.kept).reduce((sum, buffer) => sum + buffer.size, 0));
      }
      if (ctx.targets) {
        const pixels = ctx.targets.width * ctx.targets.height;
        add(ctx.targets.transient ? "transient colour capacity" : "colour", pixels * SAMPLES * 4);
        add(ctx.targets.transient ? "transient depth capacity" : "depth", pixels * SAMPLES * (ctx.targets.depthFormat === "depth32float" ? 4 : 8));
        add("pyramid", ctx.targets.pyramid.size);
        if (ctx.targets.parts) add("parts", pixels * 4);
      }
      for (const [name, size] of Object.entries(ctx.regions.held())) add(name, size);
      for (const [name, size] of Object.entries(ctx.density?.held() ?? {})) add(name, size);
      if (ctx.splatter) add("splat", ctx.splatter.held());
      for (const [name, size] of Object.entries(ctx.pointer?.held() ?? {})) add(name, size);
      return bytes;
    },
    dispose() {
      disposed = true;
      ctx.keepOnly([]);
      ctx.dropTargets();
      ctx.splatter?.dispose();
      ctx.pointer?.dispose();
      ctx.regions.dispose();
      ctx.density?.dispose();
      for (const buffer of [ctx.frameBuffer, ctx.groupBuffer, ctx.noList, ctx.noPositions, ctx.stampsResolved]) buffer?.destroy();
      for (const held of ctx.atlases.values()) held.texture.destroy();
      for (const held of ctx.packed.values()) held.buffer.destroy();
      ctx.noParts.destroy();
      ctx.stamps?.destroy();
      ctx.device.destroy();
    },
  };
}
