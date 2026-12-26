import { describe, expect, it } from "vitest";
import type { DataTexture, Texture } from "three";
import { isStaging, stagedUploads, takeStaged, type StagedMirror } from "../src/viewer/gpu/stage-upload";
import type { DrawerContext } from "../src/viewer/gpu/drawer-context";
import type { Decoder, PackedScratch } from "../src/viewer/gpu/unpack";
import { stagingRingFor } from "../src/viewer/gpu/staging-ring";

/** A buffer that only says its size. */
const bufferOf = (size: number) => ({ size, destroy() {} }) as unknown as GPUBuffer;

/** A drawer context with a device that records every write, and a decoder that records every decode. */
function drawer() {
  const writes: { buffer: GPUBuffer; offset: number; bytes: number }[] = [];
  const decodes: GPUBuffer[] = [];
  const scratch: PackedScratch = { texels: bufferOf(1 << 20), tiles: bufferOf(1 << 10) };
  const device = { queue: { writeBuffer: (buffer: GPUBuffer, offset: number, data: ArrayBufferView, from = 0, count?: number) => {
    // A typed array counts in its elements, an ArrayBuffer (the staging ring's fallback) in bytes.
    const each = (data as Uint16Array).BYTES_PER_ELEMENT ?? 1;
    writes.push({ buffer, offset, bytes: (count ?? (data.byteLength / each - from)) * each });
  } } };
  const ctx = { device, mirrored: new Map(), spare: [] as GPUBuffer[], uploaded: 0, U: { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4 },
    blank: (bytes: number) => bufferOf(Math.max(16, Math.ceil(bytes / 4) * 4)) } as unknown as DrawerContext;
  const decoder: Decoder = { scratchOf: () => scratch, decode: (_packed, _held, into) => void decodes.push(into) };
  // A ring of no buffers: every slice goes by writeBuffer, which the device records.
  return { ctx, writes, decodes, scratch, uploads: stagedUploads(ctx, decoder, stagingRingFor(device as unknown as GPUDevice, 1024, 0)) };
}

/** A staged texture of `width` x `rows` texels under `token`, packed (three 16-bit integers a site) or as floats. */
function staged(width: number, rows: number, token: number, packed: boolean): DataTexture {
  const sites = width * rows;
  const userData: Record<string, unknown> = { stagedAs: token };
  if (packed) userData.packed = { key: {}, texels: new Uint16Array(sites * 3), tiles: new Float32Array(16), layout: { tileOf: new Int32Array(sites) }, half: 0 };
  return { userData, version: 3, image: { width, height: rows, data: new Float32Array(sites * 4) } } as unknown as DataTexture;
}

describe("a staged frame sent a slice a present", () => {
  it("sends a packed frame's texels once, in order, then its tiles, and decodes it into the mirror at the last slice", () => {
    const { ctx, writes, decodes, scratch, uploads } = drawer();
    const texture = staged(8, 6, 41, true);
    expect(uploads.slice(texture, 0, 2)).toBe(true);
    expect(uploads.slice(texture, 2, 2)).toBe(true);
    const mirror = ctx.mirrored.get(texture) as StagedMirror;
    expect(decodes).toEqual([]);
    expect(mirror.staged).toBeUndefined();
    expect(uploads.slice(texture, 4, 2)).toBe(true);
    const texels = writes.filter((write) => write.buffer === scratch.texels);
    expect(texels.map((write) => [write.offset, write.bytes])).toEqual([[0, 96], [96, 96], [192, 96]]);
    expect(writes.some((write) => write.buffer === scratch.tiles)).toBe(true);
    expect(decodes).toEqual([mirror.buffer]);
    expect(mirror.buffer.size).toBe(8 * 6 * 16);
    expect([mirror.staged, mirror.version]).toEqual([41, 3]);
  });

  it("writes a float frame's rows straight into the mirror", () => {
    const { ctx, writes, uploads } = drawer();
    const texture = staged(4, 3, 7, false);
    uploads.slice(texture, 0, 2);
    uploads.slice(texture, 2, 1);
    const mirror = ctx.mirrored.get(texture) as StagedMirror;
    expect(writes.map((write) => [write.buffer === mirror.buffer, write.offset, write.bytes])).toEqual([[true, 0, 128], [true, 128, 64]]);
    expect(mirror.staged).toBe(7);
  });

  it("refuses a texture with no token, and rows whose packed size is not whole words", () => {
    const { uploads } = drawer();
    const untokened = staged(4, 2, 1, true);
    delete untokened.userData.stagedAs;
    expect(uploads.slice(untokened, 0, 2)).toBe(false);
    expect(uploads.slice(staged(3, 2, 1, true), 0, 2)).toBe(false);
  });

  it("refuses a points scene's frame, whose own path sends it, and holds nothing for it", () => {
    const { ctx, uploads } = drawer();
    const texture = staged(8, 6, 41, true);
    texture.userData.keepPacked = true;
    expect(uploads.slice(texture, 0, 6)).toBe(false);
    expect(ctx.mirrored.size).toBe(0);
  });

  it("is read as current after its swap only under the token it was sent with, and is kept until then", () => {
    const { ctx, uploads } = drawer();
    const texture = staged(4, 2, 9, true);
    uploads.slice(texture, 0, 2);
    const mirror = ctx.mirrored.get(texture) as StagedMirror;
    expect(isStaging(texture as Texture, mirror)).toBe(true);
    takeStaged(ctx.device, texture, mirror, 5);
    expect(mirror.written).toBe(5);
    const restaged = { ...mirror, written: -1 };
    texture.userData.stagedAs = 10;
    takeStaged(ctx.device, texture, restaged, 6);
    expect(restaged.written).toBe(-1);
    expect(isStaging(texture as Texture, restaged)).toBe(false);
    delete texture.userData.stagedAs;
    expect(isStaging(texture as Texture, mirror)).toBe(false);
  });
});

/** A device whose staging buffers map at once when asked, and which records every copy and writeBuffer. */
function ringDevice() {
  const copies: { from: number; to: number; offset: number; size: number }[] = [];
  const writes: { offset: number; bytes: number }[] = [];
  const pending: (() => void)[] = [];
  let made = 0;
  const device = {
    createBuffer: ({ size }: { size: number }) => {
      const id = made++;
      const memory = new Uint8Array(size);
      return { id, size, getMappedRange: (at: number, length: number) => memory.buffer.slice(at, at + length), unmap() {}, destroy() {},
        mapAsync: () => new Promise<void>((done) => pending.push(done)) };
    },
    createCommandEncoder: () => ({ copyBufferToBuffer: (from: { id: number }, _at: number, to: { id: number }, offset: number, size: number) =>
      copies.push({ from: from.id, to: to.id, offset, size }), finish: () => ({}) }),
    queue: { submit() {}, writeBuffer: (_target: unknown, offset: number, _data: unknown, _from: number, bytes: number) => writes.push({ offset, bytes }) },
  };
  return { device: device as unknown as GPUDevice, copies, writes, mapAll: () => pending.splice(0).forEach((done) => done()) };
}

describe("the staging ring", () => {
  it("copies a write through mapped buffers a chunk each, the rest by writeBuffer, and takes a buffer again once mapped", async () => {
    (globalThis as Record<string, unknown>).GPUBufferUsage ??= { MAP_WRITE: 1, COPY_SRC: 4 };
    (globalThis as Record<string, unknown>).GPUMapMode ??= { WRITE: 2 };
    const { device, copies, writes, mapAll } = ringDevice();
    const ring = stagingRingFor(device, 64, 2);
    const target = { id: 99 } as unknown as GPUBuffer;
    expect(ring.write(target, 16, new Uint8Array(200))).toBe(128);
    expect(copies.map(({ to, offset, size }) => [to, offset, size])).toEqual([[99, 16, 64], [99, 80, 64]]);
    expect(writes).toEqual([{ offset: 144, bytes: 72 }]);
    expect(ring.write(target, 0, new Uint8Array(8))).toBe(0);
    mapAll();
    await Promise.resolve();
    expect(ring.write(target, 0, new Uint8Array(8))).toBe(8);
    expect(ring.held()).toBe(128);
  });
});
