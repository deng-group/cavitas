import { onlyRuntime, type Runtime } from "../state/runtime";
import { selectionOf } from "../state/selection";
import { useScene } from "../state/store";
import { notify, notifyFailure } from "../ui/Notice";
import { hasHost, requestHostedLink } from "./host";
import { hostChannel } from "./host-channel";
import { windowChannel } from "./window-channel";
import { attachChannel, currentChannel, publishAll, receiveLinkMessage, viewerState } from "./sync";
import { useOpening } from "./opening";
import type { LinkChannel, LinkReceiver } from "./channel";
import { newSession, type LinkBootstrap, type LinkedViewerState } from "./protocol";
import { encodeDocument } from "../document/codec";
import { polyhedraWhole } from "../state/lazy-polyhedra";

/**
 * Opening a second view of this scene, by whichever route the host allows.
 *
 * Three things can happen when the button is pressed, and they are tried in the
 * order of how good the result is rather than how likely it is:
 *
 * window
 *   A browser window this page opens and writes itself into. Nothing stands
 *   between the two copies and there is no server, so this is the first choice
 *   wherever it is possible — a page on disk, a served page, JupyterLab in an
 *   ordinary tab.
 *
 * hosted
 *   A page served beside the kernel and opened by the notebook host. This is the
 *   route for VS Code, local or Remote, where the output frame is sandboxed
 *   without `allow-popups` and no window can be opened from inside it at all.
 *   The two copies are then kept in step through the kernel rather than over
 *   that port, because the same host also forbids the frame from opening a
 *   connection to it; see `host-channel.ts`.
 *
 * neither
 *   Said plainly. The old message asked the user to allow pop-ups, which in a
 *   VS Code notebook is advice about a setting that does not exist: the host
 *   withholds the permission, not a blocker the user can turn off.
 */

/**
 * What is being opened: a viewer's scene, or a split page and every pane in it.
 *
 * The routes to a window are the same for both, and so is what the button
 * says about them. What differs is the page a popup is written from, the
 * reading a served window opens on, and which link the new channel belongs to.
 */
export interface Opener {
  readonly runtime: Runtime;
  /** A clean copy of this page for a popup, with `bootstrap` ahead of its code. */
  page(bootstrap: LinkBootstrap): string;
  /** What a window served beside the kernel opens knowing. */
  reading(): NonNullable<LinkBootstrap["state"]>;
  current(): LinkChannel | null;
  attach(channel: LinkChannel): void;
  publishAll(): void;
  receive: LinkReceiver;
}

/** How long a generated address is kept reachable after the window loads. */
const REVOKE_AFTER = 60_000;

/**
 * Set once a host has refused a window, so it is not asked twice.
 *
 * A refusal is a property of the page holding this one and does not change while
 * that page is open. Retrying it on every press would put a console error under
 * every click and delay the route that does work.
 */
let windowsRefused = false;

/** How the session wrote the scene and the set into the page it served. */
const GLOBALS = ["__CAVITAS_SCENE__", "__CAVITAS_SELECTION__"] as const;

/**
 * Write what is on screen now over what the page was served with.
 *
 * The clone carries this page's own code and this page's own scene, and those
 * two have different ages: a cavity search replaces the document, and a member
 * of a large set is fetched into the manifest, so by the time somebody opens a
 * window the page is very often not showing what Python wrote into it. A window
 * that opened on the served scene would open without the markers that are the
 * reason it was opened, and could not find them for itself -- a popup has no
 * session to ask.
 */
function withTheSceneOnScreen(html: HTMLElement, live: Record<string, unknown>): void {
  const written = new Set<string>();
  const assignment = (name: string) => `window.${name}=${JSON.stringify(live[name]).replaceAll("<", "\\u003c")};`;
  for (const script of html.querySelectorAll("script:not([src])")) {
    const name = GLOBALS.find((global) => script.textContent?.startsWith(`window.${global}=`));
    if (name === undefined || live[name] === undefined) continue;
    script.textContent = assignment(name);
    written.add(name);
  }
  // A scene served as a data block was removed once read (`served.ts`): written here ahead of the application.
  for (const name of GLOBALS) {
    if (written.has(name) || live[name] === undefined) continue;
    const script = document.createElement("script");
    script.textContent = assignment(name);
    const application = html.querySelector('script[type="module"]');
    if (application) application.before(script);
    else html.querySelector("head")?.append(script);
  }
}

/** A clean copy of this single-file app, with the live state ahead of its code. */
function linkedDocument(bootstrap: LinkBootstrap & { state: LinkedViewerState }, runtime: Runtime = onlyRuntime()): string {
  const html = document.documentElement.cloneNode(true) as HTMLElement;
  html.querySelector("#cavitas-root")?.replaceChildren();
  html.querySelector("#cavitas-linked-bootstrap")?.remove();
  withTheSceneOnScreen(html, {
    __CAVITAS_SCENE__: encodeDocument(useScene.of(runtime).getState().document),
    __CAVITAS_SELECTION__: selectionOf(runtime) ?? undefined,
  });

  const script = document.createElement("script");
  script.id = "cavitas-linked-bootstrap";
  const encoded = JSON.stringify(bootstrap).replaceAll("<", "\\u003c");
  script.textContent = `window.__CAVITAS_LINKED__=${encoded};`;
  const application = html.querySelector('script[type="module"]');
  application?.before(script);
  if (!application) html.querySelector("head")?.append(script);

  const title = html.querySelector("title");
  if (title) title.textContent = `${bootstrap.state?.scene.title || "Cavitas"} — linked view`;
  return `<!doctype html>\n${html.outerHTML}`;
}

/** Open a real browser window and write this application into it. */
function openWindowPeer(opener: Opener): boolean {
  const session = newSession();
  const width = Math.round(Math.min(1200, Math.max(720, screen.availWidth * 0.82)));
  const height = Math.round(Math.min(900, Math.max(560, screen.availHeight * 0.82)));
  const left = Math.max(0, Math.round(screenX + (outerWidth - width) / 2));
  const top = Math.max(0, Math.round(screenY + (outerHeight - height) / 2));
  const opened = window.open(
    "about:blank",
    `cavitas-${session}`,
    `popup=yes,width=${width},height=${height},left=${left},top=${top}`,
  );

  if (!opened) {
    windowsRefused = true;
    return false;
  }

  // Reserve the browser window before cloning or serializing the application.
  // Some notebook and webview hosts expire or ignore a user activation while a
  // generated Blob URL is being prepared; an empty window opened directly by
  // the click keeps that activation intact. It also avoids asking the host to
  // navigate an external window to a `blob:null` address it may reject.
  // A scene whose polyhedra were deferred loads them before the copy is written: a copy never has to ask.
  const waiting = polyhedraWhole(opener.runtime);
  void waiting.then(() => writeInto(opened, opener, session), (error: unknown) => {
    try { opened.close(); } catch { /* the host owns it now */ }
    notifyFailure(`The synchronized window was not opened: ${(error as Error).message}`, opener.runtime);
  });
  return true;
}

/** Write this application into the window reserved for it; failing that, the hosted route. */
function writeInto(opened: Window, opener: Opener, session: string): void {
  const page = opener.page({ session });

  try {
    opened.document.open();
    opened.document.write(page);
    opened.document.close();
  } catch {
    // An escaped sandbox normally retains access to its new about:blank page.
    // If a host isolates it more strictly, navigate that already-open window
    // to the same self-contained document as a compatibility fallback.
    try {
      const url = URL.createObjectURL(new Blob([page], { type: "text/html" }));
      opened.location.replace(url);
      window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER);
    } catch {
      try {
        opened.close();
      } catch {
        // The host owns the failed window at this point; there is nothing else
        // this sandbox is allowed to close.
      }
      windowsRefused = true;
      openElsewhere(opener);
      return;
    }
  }

  opener.attach(windowChannel(opened, session, opener.receive));
  notify("Synchronized window opened", undefined, opener.runtime);
}

/** Ask the notebook host to open a page served beside the kernel. */
async function openHostedPeer(opener: Opener): Promise<void> {
  const opening = useOpening.getState();
  let link;
  opening.opening();
  try {
    link = await requestHostedLink(opener.reading());
  } catch (error) {
    opening.opened();
    notifyFailure(`No linked window — ${(error as Error).message}`.slice(0, 120), opener.runtime);
    return;
  }
  // Said by Python only after it has watched for the page being fetched and,
  // failing that, moved the scene to another port and watched again. So there
  // is nothing left here to attempt: the button stops being a button and
  // becomes the reading, carrying what a person can do instead.
  if (link.reachable === false) {
    useOpening.getState().unreachable(link.advice ?? []);
    notifyFailure("The window cannot reach this scene — see the button for what to do", opener.runtime);
    return;
  }
  opening.opened();
  const existing = opener.current();
  if (existing?.kind === "host" && existing.session === link.session) {
    // The session was already serving and the host has raised its window again.
    opener.publishAll();
    notify("Linked window reopened", undefined, opener.runtime);
    return;
  }
  opener.attach(hostChannel(link.session, opener.receive));
  // Said differently where the window may not have loaded. The scene is served
  // beside the kernel, and where the editor could not be asked to forward that
  // port, nothing else does, so claiming the window is open would be a guess.
  // The `ssh -L` line itself is under the viewer, outside this sandbox, where it
  // can be copied.
  notify(link.moved
      ? "Opened in a browser window — the port it was first served on was not reachable"
      : link.tunnel
        ? "Serving it — forward the port under this viewer"
        : "Opened in a browser window", undefined, opener.runtime);
}

/** The route left once the browser refuses a window: the kernel's served page, or with no kernel this page's own address. */
function openElsewhere(opener: Opener): void {
  if (hasHost()) {
    void openHostedPeer(opener);
    return;
  }
  // An export has no kernel to serve a linked copy, but it has an address of its own, and a tab opened there is the
  // same scene. It is not kept in step with this one, and the notice says so.
  const own = location.href;
  const opened = window.open(own, "_blank");
  if (!opened) {
    notifyFailure(`The browser refused a new tab — open ${own}`.slice(0, 160), opener.runtime);
    return;
  }
  try {
    opened.opener = null;
  } catch {
    // The new tab is out of reach already, which is what this asked for.
  }
  notify("Opened in a new tab, not synchronized", undefined, opener.runtime);
}

/** Open what `opener` describes beside the notebook, or raise the window already open. */
export function openWith(opener: Opener): void {
  const existing = opener.current();
  if (existing?.alive() && existing.focus()) {
    opener.publishAll();
    notify("Linked window focused", undefined, opener.runtime);
    return;
  }
  if (!windowsRefused && openWindowPeer(opener)) return;
  openElsewhere(opener);
}

function viewerOpener(runtime: Runtime): Opener {
  return {
    runtime,
    page: (bootstrap) => linkedDocument({ ...bootstrap, state: viewerState(runtime) }, runtime),
    reading: () => viewerState(runtime),
    current: () => currentChannel(runtime),
    attach: (next) => attachChannel(next, runtime),
    publishAll: () => publishAll(runtime),
    receive: (message) => receiveLinkMessage(message, runtime),
  };
}

/** Open this exact view beside the notebook, or raise the one already open. */
export function openLinkedView(runtime: Runtime = onlyRuntime()): void {
  openWith(viewerOpener(runtime));
}
