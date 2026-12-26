import { runInstalled } from "../feature/installed";
import { carriedProvider, type CarriedFeature } from "../feature/page-provider";
import { validateManifest } from "../core/manifest";
import { mountWithBoot } from "../library/mount";
import { mount, type Handle, type SceneDocument } from "../index";
import type { PanesPage } from "../shell/protocol";
import type { LinkGroup } from "../link/protocol";
import { httpStore, inlineStore, type ExportStore } from "./store";
import { markKernelless } from "../link/host";
import { pickFolder } from "./picker";
import { setHostDensity } from "../viewer/gl/density";
import "../library/viewer.css";
import "./player.css";

interface ExportDocument {
  scene?: SceneDocument;
  selection?: unknown;
  split?: PanesPage;
  controls?: LinkGroup;
  /** The features whose scripts were put in (`export(..., features=True)`). */
  features?: CarriedFeature[];
}
markKernelless();
const host = document.querySelector<HTMLElement>("#player")! as HTMLElement & { handle?: Handle };
const abort = new AbortController();
const json = async (store: ExportStore, path: string) => JSON.parse(new TextDecoder().decode(await store.read(path, abort.signal)));
async function open(store: ExportStore): Promise<void> {
  const manifest = await json(store, "manifest.json");
  validateManifest(manifest);
  const document: ExportDocument = await json(store, "document.json");
  if (document.controls) {
    const { mountControls } = await import("./controls");
    (window as unknown as { cavitasGroup: unknown }).cavitasGroup = mountControls(host, document.controls);
    host.dataset.ready = "";
    return;
  }
  host.handle?.dispose();
  await untilSized(host);
  const options = { source: store.source("") };
  const handle = document.split
    ? mountWithBoot(host, document.split.panes[0].scene, options, {
      __CAVITAS_PANES__: document.split,
      __CAVITAS_SOURCES__: document.split.panes.map((_, index) => store.source(`panes/${index}/`)),
    })
    : document.selection
      ? mountWithBoot(host, document.scene!, options, { __CAVITAS_SELECTION__: document.selection })
      : mount(host, document.scene!, options);
  host.handle = handle;
  handle.on("error", fail);
  await handle.ready;
  // The same handle a live viewer exposes, so an agent drives an exported page as it drives a notebook's.
  (window as unknown as { cavitas: unknown }).cavitas = handle.automation();
  host.dataset.ready = "";
  if (document.features) void runInstalled(carriedProvider(document.features), handle.features, (message) => fail(new Error(message))).sync();
  if (window.parent !== window) window.parent.postMessage({ board: "snapshots" }, "*");
}
/** A page in a frame that is laid out at zero size (a board card off screen, a collapsed card) waits for a size before mounting. */
function untilSized(el: HTMLElement): Promise<void> {
  if (el.clientWidth > 0 && el.clientHeight > 0) return Promise.resolve();
  return new Promise((resolve) => {
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) { observer.disconnect(); resolve(); }
    });
    observer.observe(el);
  });
}
function fail(error: unknown): void {
  const status = document.querySelector<HTMLElement>("#player-error")!;
  status.textContent = (error as Error).message;
  status.hidden = false;
}
const SNAPSHOT_DENSITY_MAX = 4;
interface Pictured {
  renderer?: () => { picture(): Promise<HTMLCanvasElement> } | null;
  renderedBy?: () => { backend: string };
  webGpuPicture?: (whole: boolean) => Promise<{ width: number; height: number; pixels: Uint8Array } | null>;
}

/** The last WebGPU frame drawn again into a texture that is freed after: a WebGL still would upload the whole scene a second time and keep it on the card. */
async function webGpuStill(cavitas: Pictured): Promise<HTMLCanvasElement | null> {
  if (cavitas.renderedBy?.().backend !== "webgpu") return null;
  const drawn = await cavitas.webGpuPicture?.(true);
  if (!drawn) return null;
  const still = document.createElement("canvas");
  still.width = drawn.width;
  still.height = drawn.height;
  still.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(drawn.pixels), drawn.width, drawn.height), 0, 0);
  return still;
}

/**
 * The page's picture, as the frame shows it, for a board that puts this frame to sleep behind a poster: the viewer's own still,
 * drawn and read in one task, laid where its canvas is on the page's background. A board reading the canvases itself gets
 * nothing from a WebGPU canvas and a blank one from the canvas a shared WebGL context copies into. `asked` is the density
 * the board wants the picture at (a board zoomed in keeps a denser picture); left out, it is the screen's, at most two.
 */
async function framePicture(asked?: number): Promise<string | null> {
  const cavitas = (window as unknown as { cavitas?: Pictured }).cavitas;
  const viewer = cavitas?.renderer?.();
  const place = host.shadowRoot?.querySelector(".viewer-host")?.getBoundingClientRect();
  if (!cavitas || !viewer || !place?.width || !place.height) return null;
  const still = (await webGpuStill(cavitas)) ?? (await viewer.picture());
  const density = asked !== undefined && Number.isFinite(asked) && asked > 0 ? Math.min(asked, SNAPSHOT_DENSITY_MAX) : Math.min(2, devicePixelRatio || 1);
  const page = document.createElement("canvas");
  page.width = Math.round(innerWidth * density);
  page.height = Math.round(innerHeight * density);
  const pen = page.getContext("2d")!;
  pen.fillStyle = getComputedStyle(document.body).backgroundColor;
  pen.fillRect(0, 0, page.width, page.height);
  pen.drawImage(still, place.left * density, place.top * density, place.width * density, place.height * density);
  return page.toDataURL("image/png");
}
window.addEventListener("message", (event) => {
  if (window.parent === window || event.source !== window.parent) return;
  const data = event.data as { board?: unknown; density?: unknown } | null;
  const density = typeof data?.density === "number" ? data.density : undefined;
  // A board zoomed in shows this page larger than its window; its canvases draw at the density it is shown at.
  if (data?.board === "density") setHostDensity(density ?? null);
  if (data?.board !== "snapshot") return;
  void framePicture(density).then((png) => png && window.parent.postMessage({ board: "snapshot", png }, "*"), () => undefined);
});
window.addEventListener("pagehide", () => { abort.abort(); host.handle?.dispose(); }, { once: true });
const block = document.querySelector("#cavitas-static-data");
if (block?.textContent) {
  // The block stays in the page: a linked window is written from a copy of this document and reads its scene there.
  const resources = JSON.parse(block.textContent);
  void open(inlineStore(resources)).catch(fail);
} else if (location.protocol === "file:") pickFolder(open);
else void open(httpStore()).then(() => document.querySelector("#folder-picker")?.remove()).catch(fail);
