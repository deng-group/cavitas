import { htmlBoot } from "../state/html-boot";
import { onlyRuntime, type Runtime } from "../state/runtime";
import { linkBootstrap } from "../link/protocol";
import { paneBootstrap } from "../shell/protocol";

/**
 * The one way this page has of asking the session a question and waiting.
 *
 * Four things go to Python and come back: a file to write, a directory to look
 * inside, one member of a set, and the cavities of the scene on screen. They
 * travel identically — the same two channels, the same envelope, the same wait
 * on a kernel that may be halfway through a cell — so the travelling lives here
 * and each caller says only what it is asking.
 *
 * A served page posts to the origin it was fetched from and waits on the
 * response. In a notebook the request goes to the widget holding this frame,
 * which sets it on the kernel — and a kernel reads its messages when it is
 * idle, so a request made while a cell is running is answered when that cell
 * finishes.
 *
 * A linked window is either of two things, and only one of them can ask. One
 * served from a session beside the kernel answers on the port it was fetched
 * from, exactly as any served page does. One written into a popup by its opener
 * carries a copy of whatever that page was told, and none of it is true there —
 * a kernel it cannot reach, an address it was never fetched from — so it offers
 * nothing that needs Python at all.
 */

/** How long to wait for a kernel that may be in the middle of a cell. */
export const KERNEL_TIMEOUT = 180_000;

/** How long to wait on a question about the filesystem, which is a fast one. */
export const BROWSE_TIMEOUT = 30_000;

/**
 * How long to wait for one member of a set to be built.
 *
 * Longer than a directory listing because it is geometry: bond perception and,
 * when the caller asked for them, a cavity search. Shorter than an export
 * because nothing is being written and a person is watching a row.
 */
export const ITEM_TIMEOUT = 60_000;

/**
 * How long to wait for a cavity search.
 *
 * Geometry rather than a file, and the only thing the panel asks for that is
 * measured in hundreds of milliseconds of arithmetic rather than in a round
 * trip: a framework of a hundred-odd atoms is a quarter of a second, and a
 * large cell several times that. Generous enough for one, short enough that a
 * kernel which is never going to answer says so before somebody presses again.
 */
export const SEARCH_TIMEOUT = 120_000;

/**
 * What a request is, as far as the travelling is concerned: an id, which is
 * what an answer is recognised by. The rest of it is between the two ends of
 * the route it is going down.
 */
export interface Asked {
  id: string;
}

/** The things a page can ask Python, named the same on both sides. */
export type Route = "export" | "browse" | "item" | "search" | "agent" | "compute" | "device";

function globals(): { __CAVITAS_RETURN__?: string; __CAVITAS_PYTHON__?: string } {
  return { __CAVITAS_RETURN__: htmlBoot<string>("__CAVITAS_RETURN__"), __CAVITAS_PYTHON__: htmlBoot<string>("__CAVITAS_PYTHON__") };
}

/** Which channel can reach Python from here, if any can. */
export function pythonChannel(): "loopback" | "widget" | null {
  const linked = linkBootstrap();
  // A linked view answers where it was fetched from, and a linked view that was
  // never fetched from anywhere answers nowhere: what its document inherited
  // from the page it was cloned out of names channels it does not have.
  if (linked) return linked.base ? "loopback" : null;
  const { __CAVITAS_RETURN__: served, __CAVITAS_PYTHON__: widget } = globals();
  if (typeof served === "string" && served) return "loopback";
  return widget === "widget" ? "widget" : null;
}

/** An identity for one question, so its answer can be recognised as its own. */
export function requestId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Where a served page posts what it wants done, and fetches what it was promised (`frames`). */
export function sessionUrl(route: Route | "frames"): URL {
  const base = linkBootstrap()?.base ?? (globals().__CAVITAS_RETURN__ as string);
  return new URL(route, new URL(base, window.location.href));
}

/**
 * Ask the session one question and wait for the answer it comes back with.
 *
 * Never throws: a channel that is not there, a session that does not answer and
 * a kernel that never gets to it are all answers of their own, because every one
 * of them is a sentence the panel has to show somebody.
 */
export async function askPython(
  route: Route,
  payload: Asked,
  timeout: number = KERNEL_TIMEOUT,
  runtime: Runtime = onlyRuntime(),
): Promise<unknown> {
  const channel = pythonChannel();
  if (channel === null) {
    return { id: payload.id, ok: false, error: "this page has no Python session behind it" };
  }
  // A pane of a split page names itself, so Python asks the right viewer.
  const pane = paneBootstrap(runtime);
  const asked = pane ? { ...payload, pane: pane.index } : payload;
  return channel === "loopback"
    ? await postToServer(route, asked)
    : await askTheKernel(route, asked, timeout);
}

async function postToServer(route: Route, payload: Asked): Promise<unknown> {
  try {
    const answer = await fetch(sessionUrl(route), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return await answer.json();
  } catch {
    return { id: payload.id, ok: false, error: "the session serving this page did not answer" };
  }
}

function askTheKernel(route: Route, payload: Asked, timeout: number): Promise<unknown> {
  const target = window.parent;
  const id = payload.id;
  if (!target || target === window) {
    return Promise.resolve({ id, ok: false, error: "no window is holding this page" });
  }
  return new Promise((resolve) => {
    const done = (result: unknown) => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(result);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { cavitas?: string; result?: Record<string, unknown> };
      if (data?.cavitas !== `${route}-result`) return;
      // Every answer carries the id it was asked under, so one that belongs to
      // another request — or to the other window — cannot be taken for this one.
      if (data.result?.id !== id) return;
      done(data.result);
    };
    const timer = window.setTimeout(
      () => done({ id, ok: false, error: "nothing answered — the kernel may still be running a cell" }),
      timeout,
    );
    window.addEventListener("message", onMessage);
    target.postMessage({ cavitas: route, request: payload }, "*");
  });
}
