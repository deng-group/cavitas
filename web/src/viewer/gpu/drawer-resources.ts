
import { copiesOf } from "./copy-rows";
import { decoderFor, unpackerFor } from "./unpack";
import { isStaging, stagedUploads, takeStaged } from "./stage-upload";
import { columnOf, columnTexels, type Packed } from "../gl/packed-textures";
import type { BufferGeometry, DataTexture, ShaderMaterial, Texture } from "three";
import { coverListBuffer } from "./coverage";

import { BLOCK, FRAME_BYTES, GROUP_BYTES, GROUP_SIZE, VERTEX_FLOATS } from "./shaders";
import { Item, SLOTS, Kept, Held, Uniforms, DrawerContext } from "./drawer-context";
import { vector } from "./uniform-vector";
import { bindCacheFor } from "./bind-cache";
import { hullPackings } from "./hull-corners";
import { pieceTextures } from "./pieces";
import { POINTS_FROM_SITES } from "../points/eligible";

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
  const mirrored = new Map<Texture, { buffer: GPUBuffer; version: number; written: number; copies?: number }>();

  const decoder = decoderFor(ctx.device);
  const unpack = unpackerFor(ctx.device, decoder);

  /** Buffers of position textures no longer read, kept for the next one read: a swap trades one texture for another. */
  const spare: GPUBuffer[] = [];

  /** A rows or positions texture sent in one write: 1 MiB of texels. */
  const ROWS_PAGE_BYTES = 1 << 20;
  /**
   * Bytes written before the queue is let drain, so the browser's staging for them is given back: sixteen pages, so the
   * renderer's transfer pool holds at most that in flight. A drain waits for every frame queued before it, and while rows
   * upload WebGL draws the scene: one page a drain had a slow card's upload wait out a whole WebGL frame a megabyte.
   */
  const ROWS_DRAIN_BYTES = 16 << 20;
  /**
   * The largest float positions sent whole ahead of the frame that draws them, past what a drain holds: those of the
   * largest scene drawn as meshes. A run carried in the page writes one such frame a step, and waiting for it to drain
   * drew every step with WebGL.
   */
  const POSITION_BYTES = 16 * POINTS_FROM_SITES;

  /** A row or position texture whose buffer is being filled in pages still, and when it will be done; a frame falls back to WebGL until they are on the card. */
  const uploading = new Map<object, Promise<void>>();

  const writtenOf = (texture: Texture): number => (texture.userData.written as number | undefined) ?? 0;

  /** Textures whose data the page let go, held only in their buffers, by how many floats they held. */
  const released = new Map<Texture, number>();

  let uploaded = 0;
  /** Bytes of rows written since the last frame went to the card: a frame carries `ROWS_DRAIN_BYTES` of them itself. */
  let aboard = 0;
  /** The rows sent a drain at a time, one texture after another, so that together they hold no more than one drain. */
  let draining: Promise<void> = Promise.resolve();

  /**
   * Bytes a frame that may wait sends before the queue drains. The browser keeps the shared memory of its largest burst for
   * as long as the page lives: a million atoms sent at once left 23 MB of it (Chrome 159, 2026-12-27).
   */
  const STEP_BYTES = 2 << 20;
  /** What is on its way a step at a time: what `sendNow` finishes. */
  const steps = new Set<() => void>();
  const send: DrawerContext["send"] = (key, bytes, write, wanted) => {
    uploaded += bytes;
    let sent = 0;
    const upTo = (end: number): void => {
      for (; sent < end; sent += ROWS_PAGE_BYTES) write(sent, Math.min(end, sent + ROWS_PAGE_BYTES));
    };
    if (!ctx.patient || bytes <= STEP_BYTES) return upTo(bytes);
    const over = (): void => { steps.delete(finish); if (uploading.get(key) === own) uploading.delete(key); };
    const finish = (): void => { if (wanted()) upTo(bytes); over(); };
    steps.add(finish);
    const own: Promise<void> = draining = draining.then(async () => {
      while (steps.has(finish) && sent < bytes && wanted()) {
        upTo(Math.min(bytes, sent + STEP_BYTES));
        await ctx.device.queue.onSubmittedWorkDone();
      }
      over();
      ctx.redraw();
    });
    uploading.set(key, own);
  };
  /** Everything on its way sent now, for a picture that cannot wait. */
  const sendNow = (): void => { for (const finish of [...steps]) finish(); };
  /**
   * The positions a view at rest can send again, given back: those read from the scene's own column. The next frame waits
   * for them, a few milliseconds a million atoms.
   */
  const restPositions = (): void => {
    if (!ctx.patient) return;
    for (const [texture, held] of mirrored) {
      if (held.buffer.size <= STEP_BYTES || !columnOf(texture) || uploading.has(texture)) continue;
      held.buffer.destroy();
      mirrored.delete(texture);
    }
  };
  /** `words` for `buffer`, sent as `send` does. */
  const sendWords = (buffer: GPUBuffer, words: Uint32Array, wanted: () => boolean): void =>
    send(buffer, words.byteLength, (from, to) => ctx.device.queue.writeBuffer(buffer, from, words as Uint32Array<ArrayBuffer>, from / 4, (to - from) / 4), wanted);

  /** Textures of atom rows (`ATOM_TEXELS` a row), which may go to the card compact as a repeat's copies (`gpu/copy-rows.ts`). */
  const atomRows = new WeakSet<Texture>();

  /** Copies a base row has in a texture's compact buffer, or 0 where it went as it is. */
  const copiesIn = (texture: Texture | null | undefined): number => (texture ? mirrored.get(texture)?.copies ?? 0 : 0);

  const mirror = (texture: Texture | null | undefined): GPUBuffer => {
    if (!texture) return noPositions;
    const image = texture.image as { data: Float32Array; width: number; height: number };
    const data = image.data;
    // A packed frame's texture may hold no floats on the page (`gl/positions.ts` `shaped`): its card copy is sized by
    // the texture, four floats a texel, and decoded there.
    const column = columnOf(texture);
    const bytes = texture.userData.packed || column ? image.width * image.height * 16 : data.byteLength;
    let held = mirrored.get(texture);
    // Rows changed under a compact buffer are laid out again from nothing.
    if (held?.copies && data.length && (held.version !== texture.version || held.written !== writtenOf(texture))) {
      held.buffer.destroy();
      mirrored.delete(texture);
      held = undefined;
    }
    const compact = !held && atomRows.has(texture) && data.length ? copiesOf(data) : null;
    if (compact) {
      const made = { buffer: blank(compact.compact.byteLength, ctx.U.STORAGE | ctx.U.COPY_DST | ctx.U.COPY_SRC), version: texture.version,
        written: writtenOf(texture), copies: compact.copies };
      ctx.device.queue.writeBuffer(made.buffer, 0, compact.compact as Float32Array<ArrayBuffer>);
      uploaded += compact.compact.byteLength;
      mirrored.set(texture, made);
      return made.buffer;
    }
    if (held && !held.copies && held.buffer.size < bytes) {
      held.buffer.destroy();
      held = undefined;
    }
    if (!held) {
      if (released.has(texture)) throw new Error("cavitas: rows let go have no buffer to draw from");
      const reused = spare.findIndex((buffer) => buffer.size === Math.max(16, Math.ceil(bytes / 4) * 4));
      held = { buffer: reused >= 0 ? spare.splice(reused, 1)[0] : blank(bytes, ctx.U.STORAGE | ctx.U.COPY_DST | ctx.U.COPY_SRC),
        version: -1, written: -1 };
      mirrored.set(texture, held);
    }
    // A frame staged ahead and sent whole under the token it still carries is on the card already (`gpu/stage-upload.ts`).
    takeStaged(ctx.device, texture, held, writtenOf(texture));
    if (held.version !== texture.version || held.written !== writtenOf(texture)) {
      if (uploading.has(texture)) return held.buffer;
      // A frame packed at eight bytes a site is sent so and decoded on the card (`gpu/unpack.ts`).
      const packed = texture.userData.packed as Packed | undefined;
      if (packed) uploaded += unpack(packed, held.buffer, bytes / 16, data);
      else if (column) {
        // Read from the scene's own column a page at a time: the page holds no texels of it (`gl/packed-textures.ts`).
        const page = new Float32Array(Math.min(bytes, ROWS_PAGE_BYTES) / 4), to = held.buffer;
        send(texture, bytes, (from, end) => {
          columnTexels(column, from / 16, page);
          ctx.device.queue.writeBuffer(to, from, page, 0, (end - from) / 4);
        }, () => mirrored.get(texture)?.buffer === to);
      }
      else if (data.byteLength > ROWS_PAGE_BYTES) {
        // Large rows or float positions sent in pages, as `points/build.ts` sends a card: one whole write leaves the
        // browser's staging at the write's size in the renderer for the life of the page. What the frame carries itself
        // is ahead of it in the queue, so the frame draws it; past that the queue drains between, and it waits.
        uploaded += data.byteLength;
        const to = held.buffer;
        const send = (from: number): number => {
          const end = Math.min(data.byteLength, from + ROWS_DRAIN_BYTES);
          for (let start = from; start < end; start += ROWS_PAGE_BYTES) {
            ctx.device.queue.writeBuffer(to, start, data.subarray(start / 4, Math.min(end, start + ROWS_PAGE_BYTES) / 4) as Float32Array<ArrayBuffer>);
          }
          return end;
        };
        const positions = texture.userData.written !== undefined && data.byteLength <= POSITION_BYTES;
        if (positions || aboard + data.byteLength <= ROWS_DRAIN_BYTES) {
          if (!positions) aboard += data.byteLength;
          for (let sent = 0; sent < data.byteLength;) sent = send(sent);
        } else uploading.set(texture, draining = draining.then(async () => {
          for (let sent = 0; sent < data.byteLength;) {
            sent = send(sent);
            await ctx.device.queue.onSubmittedWorkDone();
          }
          uploading.delete(texture);
          ctx.redraw();
        }));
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
    // Eligible groups' rows encoded first, so a group reading another's rows finds them held (`gpu/row-store.ts`).
    for (const item of items) if (!item.computedShapes) ctx.rowStore?.ensure(item);
    for (const item of items) {
      // Rows an arrow mesh also reads are sent as they are: decoded there, a repeat's arrows came out pixels apart.
      if (item.rows && item.kind === "atoms" && !items.some((other) => other.kind === "arrows" && other.rows === item.rows)) atomRows.add(item.rows);
      const read = slotsRead(item);
      // Rows the shared row store holds are encoded there, not mirrored (`gpu/row-store.ts`).
      const stored = Boolean(item.rows && ctx.rowStore?.ensure(item)), rows = stored ? null : item.rows;
      const buffer = stored ? ctx.rowStore.bufferOf(item) : null;
      const list = item.kind === "coverage" && item.count > 0 ? coverListBuffer(ctx, item.rows as DataTexture, stored ? ctx.rowStore.orderOf(item) : null) : null;
      if ((buffer && uploading.has(buffer)) || (list && uploading.has(list))) ready = false;
      for (const texture of [rows, ...pieceTextures(item), item.material.uniforms.sectorRows?.value as Texture | null,
        ...SLOTS.filter((_, slot) => read[slot]).map((name) => item.material.uniforms[name]?.value as Texture | null)]) {
        if (!texture) continue;
        // Rows let go that only the row store holds, read here through a mirror: WebGL draws until they are back.
        if (released.has(texture) && !mirrored.has(texture)) { ready = false; continue; }
        mirror(texture);
        if (uploading.has(texture)) ready = false;
      }
    }
    return ready;
  };

  /** Resolves once every row, sector and position mirror these items need is on the card. */
  const rowsSent = async (items: readonly Item[]): Promise<void> => {
    if (!mirrorsReady(items)) await Promise.all(uploading.values());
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

  const hulls = hullPackings();
  /** A geometry's packing (`gpu/hull-corners.ts`); a followed hull read from its sites packs compactly where it can. */
  const packingOf = (geometry: BufferGeometry, kind: Item["kind"], useSites = true): number => hulls.layoutOf(geometry, kind, useSites);

  const vertexNames = [["position"], ["position", "normal"], ["position", "normal", "faceSites", "offsetA", "offsetB", "offsetC", "corner"], ["position", "normal", "color"]];

  const vertexBuffer = (item: Item): GPUBuffer => {
    const geometry = item.geometry as BufferGeometry;
    const layout = packingOf(geometry, item.kind, value(item.material.uniforms as Uniforms, "useSites", 1) >= 0.5);
    const names = vertexNames[layout === 4 ? 2 : layout];
    const attributes = names.map((name) => geometry.getAttribute(name));
    const versions = `${layout} ${attributes.map((attribute) => (attribute as { version?: number }).version ?? 0).join(" ")}`;
    let held = packed.get(geometry);
    if (held && held.versions === versions) return held.buffer;
    const compact = layout === 4 ? hulls.takeCompact(geometry) : null;
    if (compact) ctx.hulls.keepIndices(geometry, compact.indices);
    if (compact) return keepPacked(geometry, held, compact.data, versions);
    const stride = VERTEX_FLOATS[layout === 4 ? 2 : layout];
    const count = attributes[0].count;
    const data = new Float32Array(Math.max(4, count * stride));
    let at = 0;
    for (const attribute of attributes) {
      for (let vertex = 0; vertex < count; vertex += 1)
        for (let k = 0; k < attribute.itemSize; k += 1) data[vertex * stride + at + k] = attribute.getComponent(vertex, k);
      at += attribute.itemSize;
    }
    return keepPacked(geometry, held, data, versions);
  };

  /** Send `data` as `geometry`'s packed vertices, in place of `held`; returns the buffer. */
  const keepPacked = (geometry: BufferGeometry, held: { buffer: GPUBuffer } | undefined, data: Float32Array<ArrayBuffer>, versions: string): GPUBuffer => {
    held?.buffer.destroy();
    const made = { buffer: blank(data.byteLength, ctx.U.STORAGE | ctx.U.COPY_DST) as GPUBuffer, versions };
    ctx.device.queue.writeBuffer(made.buffer, 0, data);
    uploaded += data.byteLength;
    packed.set(geometry, made);
    return made.buffer;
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
    // A tween or a curve the shared positions stage blended is read as a still frame of the blend (`gpu/positions-stage.ts`).
    const blended = ctx.positionsStage?.blendedOf(item);
    if (blended) return [noPositions, blended, noPositions, noPositions];
    const read = slotsRead(item);
    return SLOTS.map((name, slot) => (read[slot] ? mirror(item.material.uniforms[name]?.value as Texture | null) : noPositions));
  };

  const heldOf = new Map<ShaderMaterial, Held>();

  const keptBuffers = (kept: Kept) => [kept.flags, kept.blocks, kept.counts, kept.list, ...kept.args, kept.freshArgs, ...kept.cull,
    ...(kept.listing ? [kept.listing.params, kept.listing.combined, kept.listing.listing, kept.listing.args] : [])];

  const drop = (held: Held) => {
    for (const buffer of [held.shapes, held.bounds, held.batch, ...(held.kept ? keptBuffers(held.kept) : [])]) buffer.destroy();
  };

  const keepOnly = (items: readonly Item[]) => {
    ctx.pieces?.keepOnly(items);
    const materials = new Set<ShaderMaterial>(items.map((item) => item.material));
    for (const [material, held] of heldOf) {
      if (materials.has(material)) continue;
      drop(held);
      heldOf.delete(material);
    }
    const textures = new Set<Texture>(items.flatMap((item) => {
      const read = slotsRead(item);
      return [item.rows, ...pieceTextures(item), item.material.uniforms.atlas?.value as Texture, item.material.uniforms.sectorRows?.value as Texture,
        ...SLOTS.filter((_, slot) => read[slot]).map((name) => item.material.uniforms[name]?.value as Texture)];
    })
      .filter((texture): texture is Texture => Boolean(texture)));
    const geometries = new Set(items.map((item) => item.geometry));
    for (const [geometry, held] of packed) {
      if (geometries.has(geometry)) continue;
      held.buffer.destroy();
      packed.delete(geometry);
      ctx.hulls.forget(geometry);
    }
    for (const [texture, held] of mirrored) {
      if (textures.has(texture) || released.has(texture) || uploading.has(texture) || isStaging(texture, held)) continue;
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
    // A group whose draws compute its shapes holds none (`ctx.computes`: an engine group, or one drawn whole).
    const stored = !ctx.computes(item);
    if (held && (held.count !== item.count || held.stored !== stored)) {
      drop(held);
      held = undefined;
    }
    if (!held) {
      held = {
        stored,
        count: item.count,
        shapes: blank(stored ? item.count * (item.kind === "atoms" ? 1 : 4) * 16 : 64, ctx.U.STORAGE),
        bounds: blank(stored ? Math.ceil(item.count / BLOCK) * 2 * 16 : 32, ctx.U.STORAGE),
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

  const value = (uniforms: Uniforms, name: string, otherwise = 0): number => (uniforms[name]?.value as number | undefined) ?? otherwise;

  /** What an item's shapes are computed from: its rows and positions as they stand, and the uniforms the shape pass reads. */
  const shapedFrom = (item: Item): string => {
    const u = item.material.uniforms as Uniforms;
    const versionOf = (texture: Texture | null | undefined) => (texture ? `${texture.id}:${texture.version}:${writtenOf(texture)}` : "-");
    return [versionOf(item.rows), ...SLOTS.map((name) => versionOf(u[name]?.value as Texture | null)), ...vector(u, "weights", 4),
      ...["phase", "curved", "grow", "siteRadius", "easedPresence", "trim"].map((name) => value(u, name)), value(u, "useSites", 1),
      item.kind === "atoms" ? copiesIn(item.rows) : 0, ctx.looks.valued(item) ? `${ctx.looks.version} ${value(u, "seeThroughGroup")}` : ""].join(" ");
  };

  const bindCache = bindCacheFor(ctx.device);

  const staged = stagedUploads(ctx, decoder);

  /** The group of `layout` over `buffers`, binding 0 up, binding 1 the group uniforms' one window; made once and reused. */
  const bindings = (layout: GPUBindGroupLayout, buffers: GPUBuffer[]) =>
    bindCache.groupOf(layout, buffers.map((buffer, binding) => (binding === 1 ? { buffer, size: GROUP_SIZE } : buffer)));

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
    stagedUpload: { enumerable: true, get: () => staged },
    spare: { enumerable: true, get: () => spare },
    writtenOf: { enumerable: true, get: () => writtenOf },
    released: { enumerable: true, get: () => released },
    uploaded: { enumerable: true, get: () => uploaded, set: (value: DrawerContext["uploaded"]) => { uploaded = value; } },
    departed: { enumerable: true, get: () => () => { aboard = 0; } },
    mirror: { enumerable: true, get: () => mirror },
    copiesIn: { enumerable: true, get: () => copiesIn },
    mirrorsReady: { enumerable: true, get: () => mirrorsReady },
    rowsSent: { enumerable: true, get: () => rowsSent },
    sending: { enumerable: true, get: () => (texture: Texture) => uploading.has(texture) },
    send: { enumerable: true, get: () => send },
    sendWords: { enumerable: true, get: () => sendWords },
    sendNow: { enumerable: true, get: () => sendNow },
    restPositions: { enumerable: true, get: () => restPositions },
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
    value: { enumerable: true, get: () => value },
    vector: { enumerable: true, get: () => vector },
    shapedFrom: { enumerable: true, get: () => shapedFrom },
    bindings: { enumerable: true, get: () => bindings },
    bindCache: { enumerable: true, get: () => bindCache },
    workgroups: { enumerable: true, get: () => workgroups }
};
}
