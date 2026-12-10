/**
 * One WebGPU adapter and device for every viewer in a same-origin frame of one page.
 *
 * Sixty viewers in sixty frames would otherwise ask the browser for sixty devices and compile every pipeline sixty
 * times. The top window holds one device in a plain data record, never in a frame's closures, so it outlives the frame
 * that opened it; each frame configures its own canvas with it and keeps its own buffers and pipelines (the browser
 * deduplicates identical shader modules and pipelines on one device). A device that is lost is dropped from the record
 * by whichever frame sees it first, and the next frame to ask opens a new one. A page opened on its own and a frame of
 * another origin open a device of their own, as before.
 */

import { browserGpu } from "./backend-choice";

const KEY = "__cavitasGpuDevice";
const VERSION = 1;

interface Record {
  version: number;
  opening: Promise<{ adapter: GPUAdapter; device: GPUDevice } | null> | null;
  device: GPUDevice | null;
  users: number;
}

export interface Opened {
  adapter: GPUAdapter;
  device: GPUDevice;
  /** Give the device back: a shared one is destroyed once the last frame has let go, an own one at once. */
  release(): void;
}

const open = async (): Promise<{ adapter: GPUAdapter; device: GPUDevice } | null> => {
  const adapter = await browserGpu()?.requestAdapter({ powerPreference: "high-performance" });
  if (!adapter) return null;
  const stamped = adapter.features.has("timestamp-query");
  const exactStencil = adapter.features.has("depth32float-stencil8");
  // A marker pair drawn from a list of rows reads nine storage buffers in its vertex stage (`gpu/near-rows.ts`).
  const pairListed = adapter.limits.maxStorageBuffersPerShaderStage >= 9;
  const device = await adapter.requestDevice({
    requiredFeatures: [...(stamped ? ["timestamp-query" as const] : []), ...(exactStencil ? ["depth32float-stencil8" as const] : [])],
    requiredLimits: {
      maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize,
      maxBufferSize: adapter.limits.maxBufferSize,
      ...(pairListed ? { maxStorageBuffersPerShaderStage: 9 } : {}),
    },
  });
  return { adapter, device };
};

const topRecord = (): Record | null => {
  try {
    const top = window.top;
    if (!top || top === window) return null;
    void top.document;
    const holder = top as unknown as { [KEY]?: Record };
    holder[KEY] ??= { version: VERSION, opening: null, device: null, users: 0 };
    return holder[KEY]!.version === VERSION ? holder[KEY]! : null;
  } catch {
    return null;
  }
};

export async function openDevice(): Promise<Opened | null> {
  const record = topRecord();
  if (!record) {
    const own = await open();
    return own && { ...own, release: () => own.device.destroy() };
  }
  record.opening ??= open().then((opened) => {
    if (!opened) return null;
    record.device = opened.device;
    return opened;
  });
  const opened = await record.opening;
  if (!opened) {
    record.opening = null;
    return null;
  }
  record.users += 1;
  // Every frame watches for the loss, since the frame that opened the device may be gone by then.
  void opened.device.lost.then(() => {
    if (record.device !== opened.device) return;
    record.device = record.opening = null;
    record.users = 0;
  });
  let released = false;
  return {
    ...opened,
    release() {
      if (released) return;
      released = true;
      record.users -= 1;
      if (record.users > 0 || record.device !== opened.device) return;
      record.device = record.opening = null;
      opened.device.destroy();
    },
  };
}
