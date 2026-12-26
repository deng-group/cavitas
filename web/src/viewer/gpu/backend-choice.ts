/**
 * Which renderer a viewer uses (`spec/rendering/webgpu.md`): the boot request, whether WebGPU is wanted, whether
 * WebGL's own canvas is multisampled, and why a points scene cannot be drawn. Read by `gpu/backend.ts` and the viewer.
 */
import { htmlBoot } from "../../state/html-boot";

export type Backend = "auto" | "webgl" | "webgpu";

const BACKENDS: readonly Backend[] = ["auto", "webgl", "webgpu"];

/**
 * Which renderer the page asked for at boot (`window.__CAVITAS_RENDERER__`), read when first needed: the boot values
 * are set after the first modules load.
 */
let asked: Backend | null = null;
export const askedBackend = (): Backend => {
  if (asked) return asked;
  // A page whose entry sets no boot values (a frame's shell) keeps the request on `window`.
  const value = htmlBoot("__CAVITAS_RENDERER__") ?? (window as unknown as Record<string, unknown>).__CAVITAS_RENDERER__;
  if (value === undefined) return (asked = "auto");
  if (!BACKENDS.includes(value as Backend)) throw new Error(`__CAVITAS_RENDERER__ is ${BACKENDS.join(", ")}, not ${JSON.stringify(value)}`);
  return (asked = value as Backend);
};

/** Whether WebGPU culls (`window.__CAVITAS_CULL__`, read once at boot; false draws every row, for a benchmark). */
export const CULLS = htmlBoot("__CAVITAS_CULL__") !== false;

/** Whether `auto` uses WebGPU: it does since 2026-11-27, and a viewer whose device cannot start draws with WebGL. */
const AUTO_USES_WEBGPU = true;

/**
 * The browser's WebGPU, or undefined where `auto` does not use it: Safari and every iOS browser (all WebKit), whose WebGPU, on by default since Safari 26, crashed cavitas tabs again and again ("A problem repeatedly occurred"). The macOS app's WebKit view is not Safari and keeps WebGPU; `__CAVITAS_RENDERER__ = "webgpu"` asks for it anywhere.
 */
export const browserGpu = (): GPU | undefined => {
  if (typeof navigator === "undefined") return undefined;
  const safari = navigator.vendor === "Apple Computer, Inc." && !("__TAURI_INTERNALS__" in globalThis);
  return safari && askedBackend() !== "webgpu" ? undefined : navigator.gpu;
};

export const wantsWebGpu = (): boolean => askedBackend() === "webgpu" || (askedBackend() === "auto" && AUTO_USES_WEBGPU);

/**
 * Whether WebGL's canvas is multisampled. Not where WebGPU will draw the frames (`navigator.gpu` there, not a pane of a
 * page's canvas): WebGL then lays frames and draws only a fallback or an export, and its 4x canvas held about 100 MB of
 * the card at 2160 x 1290 (`spec/rendering/md60.md`, 2026-11-29); what WebGL does draw is multisampled in a target (`gl/target-copy.ts`). `window.__CAVITAS_WEBGL_MSAA__ = true` keeps it.
 */
export const webGlMultisampled = (onPage: boolean): boolean =>
  htmlBoot("__CAVITAS_WEBGL_MSAA__") === true || onPage || !wantsWebGpu() || !browserGpu();

/**
 * Why a viewer cannot draw a points scene (`viewer/points/`), or null where it can: under `auto` such a scene
 * alone asks for a WebGPU device.
 */
export const pointsRefusalOf = (onPage: boolean): string | null =>
  onPage ? "a viewer on a canvas its page shares"
    : askedBackend() === "webgl" ? "__CAVITAS_RENDERER__ is webgl"
      : !browserGpu() ? "no WebGPU in this browser" : null;
