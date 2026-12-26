/**
 * A staged position frame sent to the card a slice a present, ahead of the step that needs it (`gl/positions.ts`
 * `trickle`), into the buffer that will mirror its texture once it is swapped into a slot (`swapIn`). The present that
 * swaps it in then uploads and decodes nothing: before 2026-11-29 WebGPU took no slice and sent the whole frame (6.6 MB
 * packed at M2, decoded on the card) on the present that first drew it, and a present carrying a swap was ten times as
 * likely to miss its display interval in the far view (`spec/rendering/md60.md`).
 *
 * A packed frame's slices go to a scratch buffer of its own, so no other upload of the run can write over the slices
 * sent so far; the last slice writes its tiles and decodes the whole frame into the mirror. A float frame's slices go
 * straight into the mirror. The mirror is marked with the stage's token (`userData.stagedAs`), which the drawer's
 * mirror reads as current after the swap; any other write to the texture drops the token and it is sent whole again.
 */
import type { DataTexture, Texture } from "three";
import type { Packed } from "../gl/packed-textures";
import { PACKED_VALUES } from "../gl/packed-positions";
import type { DrawerContext } from "./drawer-context";
import type { Decoder, PackedScratch } from "./unpack";
import { checksDecode, largestError, recordDecoded, recordWork } from "../../lib/probe";
import { decodeFloats } from "../gl/packed-positions";
import { stagingRingFor, type StagingRing } from "./staging-ring";

/** A mirror as the drawer holds it (`gpu/drawer-resources.ts`), with the stage token its contents were sent under. */
export interface StagedMirror { buffer: GPUBuffer; version: number; written: number; copies?: number; staged?: number }

/**
 * With `window.__CAVITAS_CHECK_DECODE__` and a probe: the buffer a staged packed frame was sent into, read back when the
 * drawer first reads it as the slot's frame, and its largest error against the frame's floats recorded (`recordDecoded`),
 * as a whole-frame upload's is (`gpu/unpack.ts`). Proves the buffer bound after a swap holds the frame swapped in.
 */
function checkStaged(device: GPUDevice, texture: Texture, { buffer }: StagedMirror): void {
  const packed = texture.userData.packed as Packed | undefined;
  if (!checksDecode || !packed) return;
  const back = device.createBuffer({ size: buffer.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const copy = device.createCommandEncoder();
  copy.copyBufferToBuffer(buffer, 0, back, 0, buffer.size);
  device.queue.submit([copy.finish()]);
  const expected = new Float32Array(buffer.size / 4);
  decodeFloats(expected, packed, packed.layout);
  void back.mapAsync(GPUMapMode.READ).then(() => {
    recordDecoded(largestError(new Float32Array(back.getMappedRange()), expected, packed.layout.tileOf.length), packed.half);
    back.destroy();
  });
}

/**
 * Where `held` mirrors a frame staged ahead and sent whole under the token `texture` still carries, and the texture has
 * been written since (its swap): marked current at `written`, and checked where checks ask (`checkStaged`).
 */
export function takeStaged(device: GPUDevice, texture: Texture, held: StagedMirror, written: number): void {
  if (held.staged === undefined || held.staged !== texture.userData.stagedAs || held.version !== texture.version || held.written === written) return;
  held.written = written;
  checkStaged(device, texture, held);
}

/** Whether `held` is a staged frame's mirror still being sent or waiting for its swap, which no draw reads yet. */
export const isStaging = (texture: Texture, held: StagedMirror): boolean =>
  texture.userData.stagedAs !== undefined && (held.staged === undefined || held.staged === texture.userData.stagedAs);

export interface StagedUploads {
  /**
   * Send rows `first` to `first + count` of the staged `texture` to the card; false where it cannot be sent so (no
   * stage token, rows not four-byte aligned) or is not read as floats (a points scene's frame, which its own path sends
   * packed: decoded here it stood on the card at 16 bytes a site for nothing), and the texture is then sent whole when it is drawn, as before.
   */
  slice(texture: DataTexture, first: number, count: number): boolean;
  /** Bytes its staging ring holds on the card (`gpu/staging-ring.ts`). */
  held(): number;
}

/**
 * The staged uploads of a drawer; `decoder` is its decode pass, shared with its whole-frame uploads, and `ring` the
 * mapped buffers its slices go through (`gpu/staging-ring.ts`).
 */
export function stagedUploads(ctx: DrawerContext, decoder: Decoder, ring: StagingRing = stagingRingFor(ctx.device)): StagedUploads {
  const scratch = new Map<Packed["key"], PackedScratch>();
  /** Elements `start` to `end` of `data` sent to `into` at the byte offset of element `start`. */
  const sendRange = (into: GPUBuffer, data: Uint16Array | Float32Array, start: number, end: number): void => {
    const bytes = (end - start) * data.BYTES_PER_ELEMENT;
    const mapped = ring.write(into, start * data.BYTES_PER_ELEMENT, new Uint8Array(data.buffer, data.byteOffset + start * data.BYTES_PER_ELEMENT, bytes));
    recordWork("upload mapped (MB)", mapped / 1048576);
    recordWork("upload written (MB)", (bytes - mapped) / 1048576);
  };

  /** The mirror of `texture`, made or grown to `bytes` with nothing sent, from a spare buffer of that size where one waits. */
  const mirrorFor = (texture: Texture, bytes: number): StagedMirror => {
    const size = Math.max(16, Math.ceil(bytes / 4) * 4);
    let held = ctx.mirrored.get(texture) as StagedMirror | undefined;
    if (held && (held.copies || held.buffer.size < size)) {
      held.buffer.destroy();
      held = undefined;
    }
    if (!held) {
      const reused = ctx.spare.findIndex((buffer) => buffer.size === size);
      const buffer = reused >= 0 ? ctx.spare.splice(reused, 1)[0] : ctx.blank(bytes, ctx.U.STORAGE | ctx.U.COPY_DST | ctx.U.COPY_SRC);
      held = { buffer, version: -1, written: -1 };
      ctx.mirrored.set(texture, held);
    }
    return held;
  };

  /** Rows `first` on of a packed frame's texels written to its scratch; with `last`, its tiles too, and the frame decoded. */
  const sendPacked = (packed: Packed, width: number, first: number, count: number, last: boolean, into: GPUBuffer): number => {
    const held = decoder.scratchOf(scratch, packed);
    const start = Math.min(packed.texels.length, first * width * PACKED_VALUES);
    const end = Math.min(packed.texels.length, (first + count) * width * PACKED_VALUES);
    if (end > start) sendRange(held.texels, packed.texels, start, end);
    if (!last) return (end - start) * 2;
    ctx.device.queue.writeBuffer(held.tiles, 0, packed.tiles as Float32Array<ArrayBuffer>);
    decoder.decode(packed, held, into);
    return (end - start) * 2 + packed.tiles.byteLength;
  };

  /** Rows `first` on of a float frame written into its mirror. */
  const sendFloats = (data: Float32Array, width: number, first: number, count: number, into: GPUBuffer): number => {
    const start = Math.min(data.length, first * width * 4);
    const end = Math.min(data.length, (first + count) * width * 4);
    if (end > start) sendRange(into, data, start, end);
    return (end - start) * 4;
  };

  return {
    slice(texture, first, count) {
      const token = texture.userData.stagedAs as number | undefined;
      const image = texture.image as { width: number; height: number; data: Float32Array };
      const packed = texture.userData.packed as Packed | undefined;
      // A write's offset and size are whole words: a row of packed texels, and the packed frame, must be.
      if (token === undefined || texture.userData.keepPacked || (packed && ((image.width * PACKED_VALUES * 2) % 4 || packed.texels.byteLength % 4))) return false;
      const held = mirrorFor(texture, image.width * image.height * 16);
      if (first === 0) held.staged = undefined;
      const last = first + count >= image.height;
      ctx.uploaded += packed ? sendPacked(packed, image.width, first, count, last, held.buffer) : sendFloats(image.data, image.width, first, count, held.buffer);
      if (last) {
        held.version = texture.version;
        held.staged = token;
      }
      return true;
    },
    held: () => ring.held(),
  };
}
