/**
 * Rows the page let go once the card held them, given back to the page (`Drawer.restore`): read off the card from the
 * buffer that mirrors them (expanded where it holds a repeat's compact copies, `gpu/copy-rows.ts`), or decoded from the
 * shared row store's encoding (`gpu/row-store-restore.ts`). Either way the copy equals the one let go bit for bit.
 */
import type { DataTexture } from "three";
import { rowsBack } from "../gl/instances";
import { expandCopies } from "./copy-rows";
import type { DrawerContext } from "./drawer-context";

/** `length` floats of the rows a mirror holds, read back. */
async function fromMirror(ctx: DrawerContext, held: { buffer: GPUBuffer; copies?: number }, length: number): Promise<Float32Array> {
  const readBack = ctx.device.createBuffer({ size: held.buffer.size, usage: ctx.U.MAP_READ | ctx.U.COPY_DST });
  const encoder = ctx.device.createCommandEncoder();
  encoder.copyBufferToBuffer(held.buffer, 0, readBack, 0, held.buffer.size);
  ctx.device.queue.submit([encoder.finish()]);
  await readBack.mapAsync(GPUMapMode.READ);
  const back = new Float32Array(readBack.getMappedRange());
  const data = held.copies ? expandCopies(back, held.copies, length) : new Float32Array(length);
  if (!held.copies) data.set(back.subarray(0, length));
  readBack.unmap();
  readBack.destroy();
  return data;
}

/** Every texture let go given its rows back; one neither a mirror nor the store holds stays let go. */
export async function restoreReleased(ctx: DrawerContext): Promise<void> {
  await Promise.all([...ctx.released].map(async ([texture, length]) => {
    const held = ctx.mirrored.get(texture);
    const data = held ? await fromMirror(ctx, held, length) : await ctx.rowStore.restore(texture, length);
    if (!data || !ctx.released.has(texture)) return;
    rowsBack(texture as DataTexture, data);
    ctx.released.delete(texture);
  }));
}
