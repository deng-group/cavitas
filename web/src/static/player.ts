import { validateManifest } from "../core/manifest";
import { mountWithBoot } from "../library/mount";
import { mount, type Handle, type SceneDocument } from "../index";
import type { PanesPage } from "../shell/protocol";
import { httpStore, inlineStore, type ExportStore } from "./store";
import { markKernelless } from "../link/host";
import { pickFolder } from "./picker";
import "../library/viewer.css";
import "./player.css";

interface ExportDocument {
  scene?: SceneDocument;
  selection?: unknown;
  split?: PanesPage;
}
markKernelless();
const host = document.querySelector<HTMLElement>("#player")! as HTMLElement & { handle?: Handle };
const abort = new AbortController();
const json = async (store: ExportStore, path: string) => JSON.parse(new TextDecoder().decode(await store.read(path, abort.signal)));
async function open(store: ExportStore): Promise<void> {
  const manifest = await json(store, "manifest.json");
  validateManifest(manifest);
  const document: ExportDocument = await json(store, "document.json");
  host.handle?.dispose();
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
}
function fail(error: unknown): void {
  const status = document.querySelector<HTMLElement>("#player-error")!;
  status.textContent = (error as Error).message;
  status.hidden = false;
}
window.addEventListener("pagehide", () => { abort.abort(); host.handle?.dispose(); }, { once: true });
const block = document.querySelector("#cavitas-static-data");
if (block?.textContent) {
  const resources = JSON.parse(block.textContent);
  block.remove();
  void open(inlineStore(resources)).catch(fail);
} else if (location.protocol === "file:") pickFolder(open);
else void open(httpStore()).then(() => document.querySelector("#folder-picker")?.remove()).catch(fail);
