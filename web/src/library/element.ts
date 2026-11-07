import { mount } from "./mount";
import { mountWorkspace } from "../workspace/mount";
import type { Handle, Options, SceneDocument } from "./types";
import type { WorkspaceHandle, WorkspaceHost, WorkspaceOptions } from "../workspace/types";

/** Registration is explicit; HTMLElement is never evaluated during import. Registers `<cavitas-studio>` and its
 * retired name `<cavitas-viewer>`, each with a class of its own, since one constructor cannot be defined twice. */
export function defineCavitasStudio(): void {
  if (customElements.get("cavitas-studio")) return;
  class StudioElement extends HTMLElement {
    #scene?: SceneDocument;
    #options?: Options;
    #handle?: Handle;
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      const layout = this.ownerDocument.createElement("style");
      layout.textContent = ":host{display:block}";
      root.append(layout);
    }
    get scene() { return this.#scene; }
    set scene(value: SceneDocument | undefined) { this.#scene = value; this.#restart(); }
    get options() { return this.#options; }
    set options(value: Options | undefined) { this.#options = value; this.#restart(); }
    get handle() { return this.#handle; }
    connectedCallback() { this.#restart(); }
    disconnectedCallback() { this.#handle?.dispose(); this.#handle = undefined; }
    #restart() {
      this.#handle?.dispose(); this.#handle = undefined;
      if (this.isConnected && this.#scene) this.#handle = mount(this, this.#scene, this.#options);
    }
  }
  customElements.define("cavitas-studio", StudioElement);
  if (!customElements.get("cavitas-viewer")) customElements.define("cavitas-viewer", class extends StudioElement {});
}

/** The retired name of {@link defineCavitasStudio}. */
export const defineCavitasViewer = defineCavitasStudio;

/**
 * Registers `<cavitas-workspace>`: the Workspace (`mountWorkspace`) as an element, with `host` and `options` as
 * properties. It mounts once, when it is connected with a host; a document holds one Workspace, so a later `host`
 * is refused rather than mounting a second, and later `options` reach it as `handle.set` (distribution, link).
 */
export function defineCavitasWorkspace(): void {
  if (customElements.get("cavitas-workspace")) return;
  class WorkspaceElement extends HTMLElement {
    #host?: WorkspaceHost;
    #options?: WorkspaceOptions;
    #handle?: WorkspaceHandle;
    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      const layout = this.ownerDocument.createElement("style");
      layout.textContent = ":host{display:block;position:relative}";
      root.append(layout);
    }
    get host() { return this.#host; }
    set host(value: WorkspaceHost | undefined) {
      if (this.#handle && value !== this.#host) throw new Error("cavitas: a <cavitas-workspace> takes its host once");
      this.#host = value;
      this.#start();
    }
    get options() { return this.#options; }
    set options(value: WorkspaceOptions | undefined) {
      this.#options = value;
      if (this.#handle && value && (value.distribution || value.link)) {
        const handle = this.#handle;
        void handle.ready.then(() => handle.set({ distribution: value.distribution, link: value.link }));
      }
    }
    get handle() { return this.#handle; }
    connectedCallback() { this.#start(); }
    disconnectedCallback() { this.#handle?.dispose(); }
    #start() {
      if (!this.#handle && this.isConnected && this.#host) this.#handle = mountWorkspace(this, this.#host, this.#options);
    }
  }
  customElements.define("cavitas-workspace", WorkspaceElement);
}

/** Properties stay typed when a host uses document.createElement. */
export type CavitasWorkspaceElement = HTMLElement & {
  host?: WorkspaceHost;
  options?: WorkspaceOptions;
  readonly handle?: WorkspaceHandle;
};

/** Properties stay typed when a host uses document.createElement. */
export type CavitasStudioElement = HTMLElement & {
  scene?: SceneDocument;
  options?: Options;
  readonly handle?: Handle;
};

declare global {
  interface HTMLElementTagNameMap {
    "cavitas-studio": CavitasStudioElement;
    "cavitas-viewer": CavitasStudioElement;
    "cavitas-workspace": CavitasWorkspaceElement;
  }
}
