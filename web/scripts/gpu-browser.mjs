/**
 * How a script that needs WebGPU launches its browser, the same way everywhere.
 *
 * On Linux the GPU is SwiftShader's, asked for by flags; a Mac uses its own GPU. On Windows, Playwright's headless shell has no WebGPU
 * adapter at all, so runs there name a real browser: `CAVITAS_BROWSER_CHANNEL=chrome` (installed Chrome) or
 * `CHROME_PATH`, with `HEADED=1`. `CHROME_ARGS` replaces the default GPU flags when set, even to nothing.
 */

export const SWIFTSHADER = ["--use-angle=swiftshader", "--enable-features=Vulkan", "--use-vulkan=swiftshader", "--use-webgpu-adapter=swiftshader"];

export function gpuLaunch(extra = []) {
  const gpuFlags = process.env.CHROME_ARGS !== undefined
    ? process.env.CHROME_ARGS.split(" ").filter(Boolean)
    // A Mac draws on its own GPU (Metal): software GL there made every measurement of the app's drawing a
    // measurement of SwiftShader instead (2026-11-07, a run's playback read as 5 fps that drew at 60 on Metal).
    : process.platform === "linux" ? SWIFTSHADER : [];
  const executablePath = process.env.CHROME_PATH || undefined;
  return {
    ...(executablePath ? { executablePath } : { channel: process.env.CAVITAS_BROWSER_CHANNEL || undefined }),
    headless: process.env.HEADED !== "1",
    args: ["--enable-unsafe-webgpu", ...extra, ...gpuFlags],
  };
}

/** Print which GPU a page's WebGPU got, once a process, so every report names the hardware that drew it. */
let adapterLogged = false;
export async function logAdapter(page) {
  if (adapterLogged) return;
  adapterLogged = true;
  const adapter = await page.evaluate(async () => {
    const found = await navigator.gpu?.requestAdapter();
    if (!found) return null;
    const info = found.info ?? (await found.requestAdapterInfo?.()) ?? {};
    return { vendor: info.vendor, architecture: info.architecture, fallback: found.isFallbackAdapter ?? info.isFallbackAdapter ?? null };
  }).catch(() => null);
  console.log(`webgpu adapter: ${adapter ? JSON.stringify(adapter) : "none"}`);
}
