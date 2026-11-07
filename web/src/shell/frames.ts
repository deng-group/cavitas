import { htmlBoot } from "../state/html-boot";
import { windowRuntime } from "../state/runtime";
import { isLinkedView } from "../link/protocol";
import { panesPage } from "./protocol";

/**
 * The document each pane's frame is written from: this page, with one scene.
 *
 * The application travels once, in the split page, and every pane is a copy of
 * it — the technique `link/open.ts` uses for a linked window. The copy is taken
 * as this module loads, before anything is drawn into the page, and without
 * the page's own inline scripts: they carry every pane's scene, and a pane
 * that inherited them would hold all of them.
 */

const PLACEHOLDER = "<!--cavitas-pane-->";

/** Globals the host wrote into the split page that each pane needs as well. */
const INHERITED = ["__CAVITAS_PYTHON__", "__CAVITAS_STATE__"] as const;

function captureTemplate(): string {
  if (!panesPage(windowRuntime())) return "";
  const html = document.documentElement.cloneNode(true) as HTMLElement;
  for (const script of html.querySelectorAll('script:not([type="module"])')) script.remove();
  html.querySelector("#cavitas-root")?.replaceChildren();
  const application = html.querySelector('script[type="module"]');
  if (!application) throw new Error("cavitas: the split page carries no application to copy into its panes");
  application.before(document.createComment("cavitas-pane"));
  return `<!doctype html>\n${html.outerHTML}`;
}

let template: string | undefined;

function encoded(value: unknown): string {
  return JSON.stringify(value).replaceAll("<", "\\u003c");
}

/** Where a pane posts its state, as an address its own `about:srcdoc` can resolve. */
function returnUrl(): string | undefined {
  const value = htmlBoot("__CAVITAS_RETURN__");
  return typeof value === "string" && value ? new URL(value, window.location.href).href : undefined;
}

/** The background a pane's scene was given in Python, when it was given one. */
export function sceneBackground(index: number): string | undefined {
  const value = panesPage(windowRuntime())?.panes[index]?.scene.style?.background;
  return typeof value === "string" && /^#[0-9a-f]{3,8}$|^[a-z]+$/i.test(value) ? value : undefined;
}

/** The whole document for one pane's frame. */
export function paneDocument(index: number): string {
  const page = panesPage(windowRuntime());
  if (!page) throw new Error("cavitas: only a split page has panes");
  const pane = page.panes[index];
  const globals: Record<string, unknown> = {
    __CAVITAS_SCENE__: pane.scene,
    __CAVITAS_SELECTION__: pane.selection,
    __CAVITAS_PANE__: { index, at: pane.at, ...(isLinkedView() ? { linked: true } : {}) },
    __CAVITAS_RETURN__: returnUrl(),
  };
  for (const name of INHERITED) globals[name] = htmlBoot(name);
  const script = Object.entries(globals)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `window.${name}=${encoded(value)};`)
    .join("");
  // The frame's first paint is before its application has run; a scene that
  // names its background is that colour from the first paint, not white.
  const background = sceneBackground(index);
  const ground = background ? `<style>html,body{background:${background}}</style>` : "";
  return (template ??= captureTemplate()).replace(PLACEHOLDER, `${ground}<script>${script}</script>`);
}

/**
 * Whether the page itself was given an opaque origin, which a notebook's
 * sandbox does. Its panes are then sandboxed the same way; on a served page
 * they share its origin, so they can reach its storage and its server.
 */
export function sandboxed(): boolean {
  return window.origin === "null";
}
