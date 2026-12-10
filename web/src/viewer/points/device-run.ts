/**
 * When the device test runs and where its profile goes (`spec/rendering/device-profile.md`): the first time a scene
 * the points path draws opens on a device with no profile, while the page loads; on demand from the command and the
 * panel. The profile is kept in this page and this browser, and sent to Python for every page after it.
 */
import { askPython, KERNEL_TIMEOUT, requestId } from "../../lib/pythonChannel";
import type { Runtime } from "../../state/runtime";
import { setLoading } from "../../state/loading";
import { askedBackend } from "../gpu/backend";
import { browserGpu } from "../gpu/backend-choice";
import { deviceKey, keepProfile, profileOf, type DeviceProfile } from "./device-profile";
import { testDevice, type TestStep } from "./device-test";
import { pointsFrom } from "./eligible";

/** This device's key, or null where the browser offers no WebGPU adapter. */
export async function thisDevice(): Promise<string | null> {
  const adapter = await browserGpu()?.requestAdapter({ powerPreference: "high-performance" }).catch(() => null);
  return adapter ? deviceKey(adapter.info) : null;
}

/** Whether a scene of `sites` will be drawn by the points path on a device that has no profile yet. */
export async function wantsDeviceTest(sites: number): Promise<boolean> {
  if (sites < pointsFrom || askedBackend() === "webgl") return false;
  const device = await thisDevice();
  return device !== null && profileOf(device) === null;
}

/** Where Python keeps it, or why it was not kept there. */
export type Sent = { ok: true; path: string } | { ok: false; error: string };

/** Measure this device now, keep the profile here and send it to Python. */
export async function measureDevice(runtime: Runtime, onStep?: (step: TestStep) => void, signal?: AbortSignal): Promise<{ profile: DeviceProfile; sent: Sent }> {
  const profile = await testDevice({ onStep, signal });
  keepProfile(profile);
  const asked = { id: requestId(), profile };
  const sent = (await askPython("device", asked, KERNEL_TIMEOUT, runtime)) as Sent;
  return { profile, sent };
}

/** The test as a loading stage, step by step; a failure is said there and the scene opens with the default layout. */
export async function measureWhileLoading(runtime: Runtime): Promise<void> {
  setLoading({ said: "Measuring this device for large scenes (once per machine)" });
  try {
    await measureDevice(runtime, ({ step, steps }) =>
      setLoading({ said: "Measuring this device for large scenes (once per machine)", done: step, total: steps, unit: "step" }));
  } catch (error) {
    console.error(error);
    setLoading({ said: "This device could not be measured", failed: `${(error as Error).message}. ` +
      "The scene opens with the default layout; measure again from the Cache tab's This device row or with `cavitas device test`." });
    await new Promise((resolve) => setTimeout(resolve, 4000));
  }
}
