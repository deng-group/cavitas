
import { unpackerFor } from "./unpack";
import type { Packed } from "../gl/packed-textures";
import { Matrix4, type BufferGeometry, type ShaderMaterial, type Texture } from "three";
import { SPLAT_PIXELS } from "./splat";

import { BLOCK, FRAME_BYTES, GROUP_BYTES, GROUP_SIZE, LEVELS, VERTEX_FLOATS } from "./shaders";
import { Item, FrameView, SLOTS, SAMPLES, Kept, Held, Targets, Uniforms, DrawerContext } from "./drawer-context";
export function drawerResources(ctx: DrawerContext) {

  const blank = (bytes: number, usage: number) => ctx.device.createBuffer({ size: Math.max(16, Math.ceil(bytes / 4) * 4), usage });

  const filled = (data: Uint32Array, usage: number) => {
    const buffer = blank(data.byteLength, usage | ctx.U.COPY_DST);
    ctx.device.queue.writeBuffer(buffer, 0, data as Uint32Array<ArrayBuffer>);
    return buffer;
  };

  const frameBuffer = blank(FRAME_BYTES, ctx.U.UNIFORM | ctx.U.COPY_DST);

  let groupBuffer = blank(GROUP_BYTES, ctx.U.UNIFORM | ctx.U.COPY_DST);

  const noList = blank(16, ctx.U.STORAGE);

  const noPositions = blank(16, ctx.U.STORAGE);

  /** Bound in the pass that draws the parts depth, which cannot read the texture it writes. */
  const noParts = ctx.device.createTexture({ size: [1, 1], format: "depth32float", usage: GPUTextureUsage.TEXTURE_BINDING });

  /**
   * Every GL texture the frame reads, rows and positions, mirrored into a buffer, sent again only when its version or
   * its `userData.written` moves: a position texture swapped into a slot (`gl/positions.ts` `swapIn`) changes what it
   * holds without its version.
   */
  const mirrored = new Map<Texture, { buffer: GPUBuffer; version: number; written: number }>();

  const unpack = unpackerFor(ctx.device);

  /** Buffers of position textures no longer read, kept for the next one read: a swap trades one texture for another. */
  const spare: GPUBuffer[] = [];

  /** A rows or positions texture sent in one write: 1 MiB of texels. */
  const ROWS_PAGE_BYTES = 1 << 20;
  /** Bytes written before the queue is let drain, so the browser's staging for them is given back: one page, so
   * the renderer's transfer pool never holds more than a page in flight. */
  const ROWS_DRAIN_BYTES = 1 << 20;

  /** A row or position texture whose buffer is being filled in pages still; a frame falls back to WebGL until they are on the card. */
  const uploading = new Set<Texture>();

  const writtenOf = (texture: Texture): number => (texture.userData.written as number | undefined) ?? 0;

  /** Textures whose data the page let go, held only in their buffers, by how many floats they held. */
  const released = new Map<Texture, number>();

  const EMPTY = new Float32Array(0);

  let uploaded = 0;

  const mirror = (texture: Texture | null | undefined): GPUBuffer => {
    if (!texture) return noPositions;
    const data = (texture.image as { data: Float32Array }).data;
    let held = mirrored.get(texture);
    if (held && held.buffer.size < data.byteLength) {
      held.buffer.destroy();
      held = undefined;
    }
    if (!held) {
      if (released.has(texture)) throw new Error("cavitas: rows let go have no buffer to draw from");
      const reused = spare.findIndex((buffer) => buffer.size === Math.max(16, Math.ceil(data.byteLength / 4) * 4));
      held = { buffer: reused >= 0 ? spare.splice(reused, 1)[0] : blank(data.byteLength, ctx.U.STORAGE | ctx.U.COPY_DST | ctx.U.COPY_SRC),
        version: -1, written: -1 };
      mirrored.set(texture, held);
    }
    if (held.version !== texture.version || held.written !== writtenOf(texture)) {
      if (uploading.has(texture)) return held.buffer;
      // A frame packed at eight bytes a site is sent so and decoded on the card (`gpu/unpack.ts`).
      const packed = texture.userData.packed as Packed | undefined;
      if (packed) uploaded += unpack(packed, held.buffer, data.length / 4, data);
      else if (data.byteLength > ROWS_PAGE_BYTES) {
        // Large rows or float positions sent in pages with the queue drained as they go, as `points/build.ts` sends a
        // card: one whole write leaves the browser's staging at the write's size in the renderer for the life of the page.
        uploading.add(texture);
        uploaded += data.byteLength;
        const page = ROWS_PAGE_BYTES;
        void (async () => {
          let written = 0;
          for (let start = 0; start < data.byteLength; start += page) {
            const bytes = Math.min(page, data.byteLength - start);
            ctx.device.queue.writeBuffer(held.buffer, start, data.subarray(start / 4, (start + bytes) / 4));
            written += bytes;
            if (written >= ROWS_DRAIN_BYTES) {
              written = 0;
              await ctx.device.queue.onSubmittedWorkDone();
            }
          }
          await ctx.device.queue.onSubmittedWorkDone();
          uploading.delete(texture);
          ctx.redraw();
        })();
      } else {
        ctx.device.queue.writeBuffer(held.buffer, 0, data as Float32Array<ArrayBuffer>);
        uploaded += data.byteLength;
      }
      held.version = texture.version;
      held.written = writtenOf(texture);
    }
    return held.buffer;
  };

  /** Starts the row, sector and position mirrors these items need, and returns whether every one is on the card yet. */
  const mirrorsReady = (items: readonly Item[]): boolean => {
    let ready = true;
    for (const item of items) {
      const read = slotsRead(item);
      for (const texture of [item.rows, item.material.uniforms.sectorRows?.value as Texture | null,
        ...SLOTS.filter((_, slot) => read[slot]).map((name) => item.material.uniforms[name]?.value as Texture | null)]) {
        if (!texture) continue;
        mirror(texture);
        if (uploading.has(texture)) ready = false;
      }
    }
    return ready;
  };

  /** A badge atlas, a canvas drawn once, as an sRGB texture so it is filtered in linear light as GL does. */
  const atlases = new Map<Texture, { texture: GPUTexture; version: number }>();

  const atlasSampler = ctx.device.createSampler({ magFilter: "linear", minFilter: "linear" });

  const atlasOf = (source: Texture): GPUTexture => {
    const canvas = source.image as HTMLCanvasElement;
    let held = atlases.get(source);
    if (held && (held.texture.width !== canvas.width || held.texture.height !== canvas.height)) {
      held.texture.destroy();
      held = undefined;
    }
    if (!held) {
      held = { texture: ctx.device.createTexture({ size: [canvas.width, canvas.height], format: "rgba8unorm-srgb",
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT }), version: -1 };
      atlases.set(source, held);
    }
    if (held.version !== source.version) {
      ctx.device.queue.copyExternalImageToTexture({ source: canvas, flipY: source.flipY }, { texture: held.texture, premultipliedAlpha: false },
        [canvas.width, canvas.height]);
      held.version = source.version;
    }
    return held.texture;
  };

  /** A surface's or a line set's attributes packed per vertex (`VERTEX_FLOATS`), again only when one changes. */
  const packed = new Map<BufferGeometry, { buffer: GPUBuffer; versions: string }>();

  const packingOf = (geometry: BufferGeometry, kind: Item["kind"]): number => (kind === "lines" ? 0 : geometry.getAttribute("faceSites") ? 2 : geometry.getAttribute("color") ? 3 : 1);

  const vertexNames = [["position"], ["position", "normal"], ["position", "normal", "faceSites", "offsetA", "offsetB", "offsetC", "corner"], ["position", "normal", "color"]];

  const vertexBuffer = (item: Item): GPUBuffer => {
    const geometry = item.geometry as BufferGeometry;
    const layout = packingOf(geometry, item.kind);
    const names = vertexNames[layout];
    const attributes = names.map((name) => geometry.getAttribute(name));
    const versions = attributes.map((attribute) => (attribute as { version?: number }).version ?? 0).join(" ");
    let held = packed.get(geometry);
    if (held && held.versions === versions) return held.buffer;
    const stride = VERTEX_FLOATS[layout];
    const count = attributes[0].count;
    const data = new Float32Array(Math.max(4, count * stride));
    let at = 0;
    for (const attribute of attributes) {
      for (let vertex = 0; vertex < count; vertex += 1)
        for (let k = 0; k < attribute.itemSize; k += 1) data[vertex * stride + at + k] = attribute.getComponent(vertex, k);
      at += attribute.itemSize;
    }
    if (held) held.buffer.destroy();
    held = { buffer: blank(data.byteLength, ctx.U.STORAGE | ctx.U.COPY_DST), versions };
    ctx.device.queue.writeBuffer(held.buffer, 0, data);
    uploaded += data.byteLength;
    packed.set(geometry, held);
    return held.buffer;
  };

  /**
   * The position frames an item's shaders read this frame, mirrored; the rest are bound empty and never sent. At rest
   * that is the one frame shown: a still reads `from`, a tween `from` and `to`, a played curve the frames it weighs.
   */
  const slotsRead = (item: Item): boolean[] => {
    const u = item.material.uniforms as Uniforms;
    if (value(u, "useSites", 1) < 0.5 && value(u, "siteRadius") < 0.5) return [false, false, false, false];
    if (value(u, "curved") < 0.5) return [false, true, value(u, "phase") !== 0, false];
    return vector(u, "weights", 4).map((weight) => weight !== 0);
  };

  const positionsOf = (item: Item) => {
    const read = slotsRead(item);
    return SLOTS.map((name, slot) => (read[slot] ? mirror(item.material.uniforms[name]?.value as Texture | null) : noPositions));
  };

  const heldOf = new Map<ShaderMaterial, Held>();

  const keptBuffers = (kept: Kept) => [kept.flags, kept.blocks, kept.counts, kept.list, ...kept.args, kept.freshArgs, ...kept.cull];

  const drop = (held: Held) => {
    for (const buffer of [held.shapes, held.bounds, held.batch, ...(held.kept ? keptBuffers(held.kept) : [])]) buffer.destroy();
  };

  const keepOnly = (items: readonly Item[]) => {
    const materials = new Set<ShaderMaterial>(items.map((item) => item.material));
    for (const [material, held] of heldOf) {
      if (materials.has(material)) continue;
      drop(held);
      heldOf.delete(material);
    }
    const textures = new Set<Texture>(items.flatMap((item) => {
      const read = slotsRead(item);
      return [item.rows, item.material.uniforms.atlas?.value as Texture, item.material.uniforms.sectorRows?.value as Texture,
        ...SLOTS.filter((_, slot) => read[slot]).map((name) => item.material.uniforms[name]?.value as Texture)];
    })
      .filter((texture): texture is Texture => Boolean(texture)));
    const geometries = new Set(items.map((item) => item.geometry));
    for (const [geometry, held] of packed) {
      if (geometries.has(geometry)) continue;
      held.buffer.destroy();
      packed.delete(geometry);
    }
    for (const [texture, held] of mirrored) {
      if (textures.has(texture) || released.has(texture) || uploading.has(texture)) continue;
      if (texture.userData.written !== undefined && spare.length < 2 && items.length) spare.push(held.buffer);
      else held.buffer.destroy();
      mirrored.delete(texture);
    }
    if (!items.length) for (const buffer of spare.splice(0)) buffer.destroy();
    for (const [texture, held] of atlases) {
      if (textures.has(texture)) continue;
      held.texture.destroy();
      atlases.delete(texture);
    }
  };

  const heldFor = (item: Item): Held => {
    let held = heldOf.get(item.material);
    if (held && held.count !== item.count) {
      drop(held);
      held = undefined;
    }
    if (!held) {
      held = {
        count: item.count,
        shapes: blank(item.count * (item.kind === "atoms" ? 1 : 4) * 16, ctx.U.STORAGE),
        bounds: blank(Math.ceil(item.count / BLOCK) * 2 * 16, ctx.U.STORAGE),
        batch: filled(new Uint32Array([item.kind === "bonds" ? 1 : 0, item.count, 0, 0]), ctx.U.UNIFORM),
        kept: null,
        shapedFor: "",
      };
      heldOf.set(item.material, held);
    }
    return held;
  };

  const keptFor = (item: Item, held: Held): Kept => {
    if (held.kept) return held.kept;
    const blocks = Math.ceil(item.count / BLOCK);
    // A binding's offset is a multiple of 256 bytes; a list binding is at least 16.
    const stride = Math.ceil(Math.max(4, item.count) / 64) * 64;
    const args = () => filled(new Uint32Array([4, 0, 0, 0]), ctx.U.INDIRECT);
    const cull = (side: number) => filled(new Uint32Array([item.kind === "bonds" ? 1 : 0, item.count, blocks, side, side * stride, 2 * stride, 0, 0]), ctx.U.UNIFORM);
    held.kept = {
      count: item.count,
      stride,
      side: 0,
      drewFrom: 0,
      // Two halves of a bit a row, each a whole number of blocks.
      flags: filled(new Uint32Array(2 * blocks * (BLOCK / 32)), ctx.U.STORAGE),
      blocks: blank(2 * blocks * 4, ctx.U.STORAGE),
      counts: blank(16, ctx.U.STORAGE | ctx.U.COPY_SRC),
      list: blank(3 * stride * 4, ctx.U.STORAGE),
      args: [args(), args()],
      freshArgs: args(),
      cull: [cull(0), cull(1)],
    };
    return held.kept;
  };

  let targets: Targets | null = null;

  const dropTargets = () => {
    if (!targets) return;
    targets.colour.destroy();
    targets.depth.destroy();
    targets.parts?.destroy();
    for (const buffer of targets.owned) buffer.destroy();
  };

  const targetsFor = (width: number, height: number, depthFormat: GPUTextureFormat, culling: boolean, transient = false): Targets => {
    transient &&= !culling && SAMPLES > 1 && typeof GPUTextureUsage.TRANSIENT_ATTACHMENT === "number";
    if (targets && targets.width === width && targets.height === height && targets.depthFormat === depthFormat && targets.culling === culling && targets.transient === transient) return targets;
    dropTargets();
    const sizes: [number, number][] = [];
    const table = new Uint32Array(LEVELS * 4);
    let total = 0;
    for (let w = width, h = height; culling && sizes.length < LEVELS; w = Math.ceil(w / 2), h = Math.ceil(h / 2)) {
      table.set([w, h, total, 0], sizes.length * 4);
      sizes.push([w, h]);
      total += w * h;
      if (w === 1 && h === 1) break;
    }
    table[3] = sizes.length;
    const depth = ctx.device.createTexture({ size: [width, height], sampleCount: SAMPLES, format: depthFormat,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | (transient ? GPUTextureUsage.TRANSIENT_ATTACHMENT : GPUTextureUsage.TEXTURE_BINDING) });
    const pyramid = blank(Math.max(16, total * 4), ctx.U.STORAGE);
    const levels = filled(table, ctx.U.UNIFORM);
    const owned = [pyramid, levels];
    // One sample a pixel culls nothing, so no pyramid reads the depth (whose binding wants a multisampled texture).
    const steps = SAMPLES === 1 ? [] : sizes.map((_, at) => {
      const level = filled(new Uint32Array([at, 0, 0, 0]), ctx.U.UNIFORM);
      owned.push(level);
      return ctx.device.createBindGroup({ layout: ctx.pyramidLayout, entries: [
        { binding: 0, resource: { buffer: levels } },
        { binding: 1, resource: { buffer: pyramid } },
        { binding: 2, resource: { buffer: level } },
        { binding: 3, resource: depth.createView({ aspect: "depth-only" }) },
      ] });
    });
    targets = {
      width, height, depth, depthFormat, culling, transient, pyramid, levels, sizes, steps, owned,
      parts: null,
      colour: ctx.device.createTexture({ size: [width, height], sampleCount: SAMPLES, format: ctx.format, usage: GPUTextureUsage.RENDER_ATTACHMENT | (transient ? GPUTextureUsage.TRANSIENT_ATTACHMENT : 0) }),
    };
    return targets;
  };

  const eye = new Matrix4();

  const value = (uniforms: Uniforms, name: string, otherwise = 0): number => (uniforms[name]?.value as number | undefined) ?? otherwise;

  const vector = (uniforms: Uniforms, name: string, length: number): number[] => {
    const held = uniforms[name]?.value as { toArray?: () => number[] } | undefined;
    return (held?.toArray ? held.toArray() : []).concat([0, 0, 0, 0]).slice(0, length);
  };

  /** What an item's shapes are computed from: its rows and positions as they stand, and the uniforms the shape pass reads. */
  const shapedFrom = (item: Item): string => {
    const u = item.material.uniforms as Uniforms;
    const versionOf = (texture: Texture | null | undefined) => (texture ? `${texture.id}:${texture.version}:${writtenOf(texture)}` : "-");
    return [versionOf(item.rows), ...SLOTS.map((name) => versionOf(u[name]?.value as Texture | null)), ...vector(u, "weights", 4),
      ...["phase", "curved", "grow", "siteRadius", "easedPresence", "trim"].map((name) => value(u, name)), value(u, "useSites", 1)].join(" ");
  };

  /** The frame's camera and canvas, and each item's own uniforms at `GROUP_BYTES` apart, `listed` set for culled items. */
  const writeUniforms = (items: readonly Item[], view: FrameView, whole: boolean, splatted: ReadonlyMap<Item, number>): void => {
    const frame = new Float32Array(FRAME_BYTES / 4);
    frame.set(view.projection.elements, 0);
    frame.set([2 / view.width, 2 / view.height, view.width, view.height], 16);
    frame.set(view.tile ? [view.tile.left, view.tile.top, view.tile.width, view.tile.height] : [0, 0, view.width, view.height], 20);
    ctx.device.queue.writeBuffer(frameBuffer, 0, frame);
    if (groupBuffer.size < Math.max(1, items.length) * GROUP_BYTES) {
      groupBuffer.destroy();
      groupBuffer = blank(items.length * GROUP_BYTES, ctx.U.UNIFORM | ctx.U.COPY_DST);
    }
    const groups = new ArrayBuffer(Math.max(1, items.length) * GROUP_BYTES);
    items.forEach((item, at) => {
      const u = item.material.uniforms as Uniforms;
      const floats = new Float32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4);
      floats.set(item.modelView.elements, 0);
      floats.set([
        value(u, "groupOpacity", 1), value(u, "groupVeil"), value(u, "fogLevel"), value(u, "lightFloor"),
        value(u, "stickRadius"), item.kind === "atoms" ? value(u, "hideAtomBelow") : value(u, "hideStickBelow"), 0, value(u, "trim"),
        ...vector(u, "tint", 3), value(u, "tinted"),
        value(u, "profile"), value(u, "backFace"), value(u, "grow"), value(u, "siteRadius"),
        value(u, "easedPresence"), value(u, "useSites", 1), value(u, "fogNear"), value(u, "fogFar", 1),
        ...vector(u, "weights", 4),
        ...vector(u, "lightDirection", 3), value(u, "phase"),
        ...vector(u, "fogColor", 3), value(u, "curved"),
      ], 16);
      eye.copy(item.modelView).invert();
      floats.set([eye.elements[12], eye.elements[13], eye.elements[14], value(u, "alphaTest"), ...vector(u, "texel", 2), ...vector(u, "screen", 2),
        item.material.userData.inFront ? 1 : 0], 48);
      // Group.packing, the word after inFront.
      new Uint32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4)[57] = item.geometry ? packingOf(item.geometry, item.kind) : 0;
      floats[58] = item.material.uniforms.partsDepth ? 1 : 0;
      new Uint32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4)[22] = item.culled && !whole ? 1 : 0;
      // Group.splatBelow, splatBase and splatEnd: the rows' ids in the splat pass run from base + 1 to end.
      const base = splatted.get(item);
      floats[59] = base === undefined ? 0 : SPLAT_PIXELS;
      new Uint32Array(groups, at * GROUP_BYTES, GROUP_SIZE / 4).set(base === undefined ? [0, 0] : [base, base + item.count], 60);
    });
    ctx.device.queue.writeBuffer(groupBuffer, 0, groups);
  };

  const bindings = (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) => ctx.device.createBindGroup({
    layout, entries: buffers.map((buffer, binding) => ({ binding, resource: binding === 1 ? { buffer, size: GROUP_SIZE } : { buffer } })),
  });

  const workgroups = (count: number): [number, number] => {
    const groups = Math.ceil(Math.max(1, count) / BLOCK);
    return [Math.min(groups, 65535), Math.ceil(groups / 65535)];
  };
return {
    blank: { enumerable: true, get: () => blank },
    filled: { enumerable: true, get: () => filled },
    frameBuffer: { enumerable: true, get: () => frameBuffer },
    groupBuffer: { enumerable: true, get: () => groupBuffer, set: (value: DrawerContext["groupBuffer"]) => { groupBuffer = value; } },
    noList: { enumerable: true, get: () => noList },
    noPositions: { enumerable: true, get: () => noPositions },
    noParts: { enumerable: true, get: () => noParts },
    mirrored: { enumerable: true, get: () => mirrored },
    unpack: { enumerable: true, get: () => unpack },
    spare: { enumerable: true, get: () => spare },
    writtenOf: { enumerable: true, get: () => writtenOf },
    released: { enumerable: true, get: () => released },
    EMPTY: { enumerable: true, get: () => EMPTY },
    uploaded: { enumerable: true, get: () => uploaded, set: (value: DrawerContext["uploaded"]) => { uploaded = value; } },
    mirror: { enumerable: true, get: () => mirror },
    mirrorsReady: { enumerable: true, get: () => mirrorsReady },
    atlases: { enumerable: true, get: () => atlases },
    atlasSampler: { enumerable: true, get: () => atlasSampler },
    atlasOf: { enumerable: true, get: () => atlasOf },
    packed: { enumerable: true, get: () => packed },
    packingOf: { enumerable: true, get: () => packingOf },
    vertexNames: { enumerable: true, get: () => vertexNames },
    vertexBuffer: { enumerable: true, get: () => vertexBuffer },
    slotsRead: { enumerable: true, get: () => slotsRead },
    positionsOf: { enumerable: true, get: () => positionsOf },
    heldOf: { enumerable: true, get: () => heldOf },
    keptBuffers: { enumerable: true, get: () => keptBuffers },
    drop: { enumerable: true, get: () => drop },
    keepOnly: { enumerable: true, get: () => keepOnly },
    heldFor: { enumerable: true, get: () => heldFor },
    keptFor: { enumerable: true, get: () => keptFor },
    targets: { enumerable: true, get: () => targets, set: (value: DrawerContext["targets"]) => { targets = value; } },
    dropTargets: { enumerable: true, get: () => dropTargets },
    targetsFor: { enumerable: true, get: () => targetsFor },
    eye: { enumerable: true, get: () => eye },
    value: { enumerable: true, get: () => value },
    vector: { enumerable: true, get: () => vector },
    shapedFrom: { enumerable: true, get: () => shapedFrom },
    writeUniforms: { enumerable: true, get: () => writeUniforms },
    bindings: { enumerable: true, get: () => bindings },
    workgroups: { enumerable: true, get: () => workgroups }
};
}
