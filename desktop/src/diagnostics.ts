import { drawnBy } from "../../web/src/viewer/gpu/backend";

/** The Workspace's one canvas, inside its shadow root. */
export function sharedCanvas(): HTMLCanvasElement | null {
  for (const element of document.querySelectorAll<HTMLElement>("*")) {
    const found = element.shadowRoot?.querySelector<HTMLCanvasElement>("canvas.shell-canvas");
    if (found) return found;
  }
  return document.querySelector<HTMLCanvasElement>("canvas.shell-canvas");
}

/** Query the active shared renderer; a probe used before opening is immediately released. */
export async function diagnostics(): Promise<Record<string, unknown>> {
  const active = sharedCanvas();
  const canvas = active ?? document.createElement("canvas");
  const gl = canvas.getContext("webgl2");
  const info: Record<string, unknown> = { WebGL: gl ? gl.getParameter(gl.VERSION) : "Unavailable" };
  if (gl) {
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    info.Adapter = debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const drawn = drawnBy();
    // Panes on one shared canvas never ask for WebGPU (`spec/rendering/webgpu.md`, "Refused by name"), so a Workspace draws WebGL 2.
    info.Backend = drawn.backend === "webgpu" ? "WebGPU" : active ? "WebGL 2 (the panes share one canvas)" : drawn.reason === "not asked" ? "Nothing drawn yet" : `WebGL 2 (${drawn.reason})`;
    info["Maximum texture size"] = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    info["Maximum vertex texture units"] = gl.getParameter(gl.MAX_VERTEX_TEXTURE_IMAGE_UNITS);
    info["Maximum renderbuffer size"] = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    if (!active) gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(options: { powerPreference: string }): Promise<{ info?: unknown; limits?: object } | null> } }).gpu;
  if (gpu) {
    const adapter = await gpu.requestAdapter({ powerPreference: "high-performance" });
    info.WebGPU = adapter ? "Available" : "No adapter";
    if (adapter) {
      const read = (value: object | undefined, names: string[]) => Object.fromEntries(names.map((name) => [name, (value as Record<string, unknown> | undefined)?.[name] ?? "Unavailable"]));
      info["WebGPU adapter"] = typeof adapter.info === "object" && adapter.info !== null ? read(adapter.info, ["vendor", "architecture", "device", "description"]) : "Metadata unavailable";
      info["WebGPU limits"] = read(adapter.limits, ["maxTextureDimension2D", "maxBufferSize", "maxStorageBufferBindingSize", "maxComputeWorkgroupsPerDimension"]);
    }
  } else info.WebGPU = "Unavailable in this webview";
  return info;
}
