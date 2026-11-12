import { HOST_ENVELOPE } from "./protocol";
import type { LinkBootstrap } from "./protocol";

/**
 * Asking the page that holds this frame to put the viewer in a real window.
 *
 * A notebook output cannot open a window in VS Code, and neither can the webview
 * around it: the host withholds `allow-popups` from both. What the host *can* do
 * is follow a link, and VS Code follows one by handing it to the operating
 * system's browser — tunnelling the port first when the kernel is on the far end
 * of a Remote-SSH connection, which is the case this whole route exists for.
 *
 * So the frame asks, and the answer comes back from Python by way of the widget
 * holding the frame: a session server is started beside the kernel, and its
 * address is what arrives here. The reply is deliberately explicit about failing
 * — a notebook with no kernel behind it has nothing to serve with, and saying so
 * is better than a button that quietly does nothing.
 */

/**
 * How long the kernel has to answer, and how long the page holding this frame
 * has to say it heard the question at all.
 *
 * The two are separate because they fail for completely different reasons and a
 * single timeout cannot tell them apart. The acknowledgement is answered in the
 * browser, by the widget's own front end, and so is immediate or never: never
 * means there is no relay there — a viewer shown by a kernel that imported an
 * older version of this package and cached it, or a notebook whose scripts were
 * stripped. The address is answered by Python, and can be slow simply because
 * the kernel is in the middle of a cell.
 */
const ACKNOWLEDGED = 600;

/**
 * Long enough for Python to hold the editor to its word before answering.
 *
 * A press that has to be repaired is four waits deep: the editor is asked to
 * open the address and may take its own timeout over it, the page is waited for,
 * the scene is moved to another port and the editor asked again, and that page
 * is waited for too. Python does all of it before replying, because only Python
 * can see whether the page was ever fetched. This has to cover the sum, or the
 * panel gives up on a press that is about to succeed and reports a busy kernel.
 */
const PATIENCE = 30_000;

export interface HostedLink {
  url: string;
  session: string;
  /**
   * The `ssh -L` line that makes the address above reachable, when the kernel is
   * on the far end of an SSH connection and the host will not forward the port
   * itself. Absent when the browser and the kernel are on the same machine. The
   * line itself is shown by the widget holding this frame, which is outside the
   * sandbox and can be copied from; here it only decides what the panel says.
   */
  tunnel?: string;
  /**
   * Set when the editor was asked through its own command line and opened the
   * address itself, forwarding the port on the way. The window is already on
   * screen; nothing else should try to put it there.
   */
  delivered?: boolean;
  /**
   * Set to false only once the page has been shown not to reach the browser:
   * the editor opened an address, nothing fetched it, the scene moved to another
   * port, and nothing fetched that either. Absent means the question was not
   * asked or was answered well -- an older kernel sends nothing here, and a
   * window that loaded needs no field to say so.
   */
  reachable?: boolean;
  /** Set when the scene had to move ports before the window could reach it. */
  moved?: boolean;
  /** What a person can do about an address neither route could reach. */
  advice?: string[];
}

interface HostReply {
  cavitas?: string;
  kind?: string;
  url?: string;
  session?: string;
  reason?: string;
  tunnel?: string;
  delivered?: boolean;
  reachable?: boolean;
  moved?: boolean;
  advice?: string[];
  /** Which press this is about. See `requestHostedLink`. */
  request?: number;
}

/**
 * Set by a page that no kernel stands behind: an export opened from disk or a
 * server, which a frame around it cannot make into a notebook.
 */
let kernelless = false;

/** Say that no notebook kernel serves this page, so nothing asks one for a window. */
export function markKernelless(): void {
  kernelless = true;
}

/** Whether there is any page above this one that could answer at all. */
export function hasHost(): boolean {
  return !kernelless && Boolean(window.parent && window.parent !== window);
}

/**
 * Ask for a served address for this scene, and wait for the answer.
 *
 * Resolves with the address once the session is serving, and rejects with the
 * reason it cannot be — including simply not being answered, which is what an
 * untrusted notebook and a kernel-less HTML export both look like from here.
 */
export function requestHostedLink(state: LinkBootstrap["state"]): Promise<HostedLink> {
  if (!hasHost()) {
    return Promise.reject(new Error("this page is not being shown by a notebook"));
  }
  return new Promise<HostedLink>((resolve, reject) => {
    let timer = 0;
    /**
     * Which press this promise is waiting on.
     *
     * The page holding this frame counts the presses and Python stamps every
     * reply with the one it answers, so the number is already on the wire in
     * both directions; it only had to be said back to the frame, which the
     * acknowledgement now does. Without it there is one global slot: two
     * presses in flight both settle on whichever reply lands first, so a press
     * that failed can be reported as the address another press opened.
     *
     * It stays null against a host older than this build, which sends no number
     * -- and a host that sends none has one press in flight by construction, so
     * taking any answer is right there rather than merely tolerated.
     */
    let mine: number | null = null;
    const settle = (finish: () => void) => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      finish();
    };
    const give = (delay: number, reason: string) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => settle(() => reject(new Error(reason))), delay);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window.parent) return;
      const data = event.data as HostReply;
      if (!data || data.cavitas !== HOST_ENVELOPE) return;
      if (data.kind === "accepted") {
        if (typeof data.request === "number") mine = data.request;
        give(PATIENCE, "the kernel did not answer; it may be running a cell");
        return;
      }
      if (mine !== null && typeof data.request === "number" && data.request !== mine) return;
      if (data.kind === "opened" && data.url && data.session) {
        const link = {
          url: data.url,
          session: data.session,
          tunnel: data.tunnel,
          delivered: data.delivered,
          reachable: data.reachable,
          moved: data.moved,
          advice: data.advice,
        };
        settle(() => resolve(link));
        return;
      }
      if (data.kind === "unavailable") {
        settle(() => reject(new Error(data.reason || "this notebook cannot serve the viewer")));
      }
    };

    give(ACKNOWLEDGED, "restart the kernel, then run the cell again");
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ cavitas: HOST_ENVELOPE, kind: "request", state }, "*");
  });
}
