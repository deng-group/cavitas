/**
 * Uploads through a ring of mapped staging buffers (`spec/rendering/md60.md`, "Pipelined presents"): a write copies its
 * bytes into buffers the card has already mapped for writing, and one submitted copy per buffer moves them into the
 * target. Each buffer used is mapped again without waiting (`mapAsync` resolves on a later task), so the page never waits
 * on the card. Where no mapped buffer is ready, the rest of the write goes by `queue.writeBuffer`, as before.
 *
 * Measured on the Iris Xe in Chrome 158 (2026-11-29): 2 MiB sent by `writeBuffer` cost the page 1.1 ms, by a mapped
 * buffer 0.4 ms. A write of that size has `writeBuffer` fill fresh shared memory each call; a mapped buffer's memory is
 * reused. This is this project's own construction over the WebGPU buffer-mapping API.
 */

/** Bytes one staging buffer holds. */
export const STAGING_CHUNK = 2 ** 20;
/** Staging buffers in the ring: about three presents' slices of a million-site frame. */
export const STAGING_COUNT = 8;

export interface StagingRing {
  /**
   * Send `bytes` (a word-aligned view) to `target` at `offset` (a multiple of four): through mapped buffers while any
   * are ready, the rest by `writeBuffer`. Returns the bytes that went through mapped buffers.
   */
  write(target: GPUBuffer, offset: number, bytes: Uint8Array): number;
  /** Bytes the ring holds on the card. */
  held(): number;
  dispose(): void;
}

/**
 * A ring of `count` buffers of `chunk` bytes on `device`, made mapped at the first write (a scene that never stages a
 * frame holds none). A buffer whose mapping fails (the device lost) leaves the ring, and writes fall back to `writeBuffer`.
 */
export function stagingRingFor(device: GPUDevice, chunk = STAGING_CHUNK, count = STAGING_COUNT): StagingRing {
  const all: GPUBuffer[] = [];
  const ready: GPUBuffer[] = [];
  let disposed = false;
  /** The ring's buffers, made mapped the first time a write asks. */
  const made = (): void => {
    if (all.length || !count) return;
    for (let at = 0; at < count; at += 1) all.push(device.createBuffer({ size: chunk, usage: GPUBufferUsage.MAP_WRITE | GPUBufferUsage.COPY_SRC, mappedAtCreation: true }));
    ready.push(...all);
  };

  /** `buffer` mapped again for a later write, back in the ring once it is. */
  const remap = (buffer: GPUBuffer): void => {
    buffer.mapAsync(GPUMapMode.WRITE).then(
      () => { if (disposed) buffer.destroy(); else ready.push(buffer); },
      () => buffer.destroy(),
    );
  };

  return {
    write(target, offset, bytes) {
      made();
      let sent = 0;
      let encoder: GPUCommandEncoder | null = null;
      const used: GPUBuffer[] = [];
      while (sent < bytes.byteLength && ready.length) {
        const size = Math.min(chunk, bytes.byteLength - sent);
        const buffer = ready.pop()!;
        new Uint8Array(buffer.getMappedRange(0, size)).set(bytes.subarray(sent, sent + size));
        buffer.unmap();
        (encoder ??= device.createCommandEncoder()).copyBufferToBuffer(buffer, 0, target, offset + sent, size);
        used.push(buffer);
        sent += size;
      }
      if (encoder) device.queue.submit([encoder.finish()]);
      for (const buffer of used) remap(buffer);
      if (sent < bytes.byteLength) {
        device.queue.writeBuffer(target, offset + sent, bytes.buffer as ArrayBuffer, bytes.byteOffset + sent, bytes.byteLength - sent);
      }
      return sent;
    },
    held: () => all.length * chunk,
    dispose() {
      disposed = true;
      for (const buffer of ready) buffer.destroy();
      ready.length = 0;
    },
  };
}
