import type { LinkChannel, LinkReceiver } from "./channel";
import { reportLinkHealth } from "./status";
import { LINK_ENVELOPE, type LinkMessage } from "./protocol";

/**
 * The link between an opener and the window it opened.
 *
 * This is the fast path and the original one: no server stands between the two
 * pages, so a camera reaches the peer in the same frame it moved in. It exists
 * wherever a browser will hand out a window — a page opened from disk, a page
 * served over HTTP, JupyterLab in an ordinary tab — and nowhere that a host
 * withholds `allow-popups`, which is why it is not the only transport.
 *
 * Messages are filtered on the peer window itself rather than on an origin. The
 * frame a notebook shows this application in is sandboxed without
 * `allow-same-origin`, so both ends have opaque origins and neither can name the
 * other's; the window identity is the thing that actually distinguishes a peer
 * from the rest of the page.
 */
export function windowChannel(peer: Window, session: string, receive: LinkReceiver): LinkChannel {
  const onMessage = (event: MessageEvent) => {
    if (event.source !== peer) return;
    const data = event.data as { cavitas?: string; session?: string } & LinkMessage;
    if (!data || data.cavitas !== LINK_ENVELOPE || data.session !== session) return;
    receive(data);
  };
  window.addEventListener("message", onMessage);
  reportLinkHealth("live");

  const open = () => {
    try {
      return !peer.closed;
    } catch {
      // A window this page is no longer allowed to inspect is still a window.
      return true;
    }
  };

  return {
    kind: "window",
    session,
    send(message) {
      if (!open()) return;
      try {
        peer.postMessage({ cavitas: LINK_ENVELOPE, session, ...message }, "*");
      } catch {
        // The peer went away between the check and the post. The next reading
        // replaces this one, so there is nothing to retry.
      }
    },
    alive: open,
    focus() {
      if (!open()) return false;
      try {
        peer.focus();
        return true;
      } catch {
        return false;
      }
    },
    close() {
      window.removeEventListener("message", onMessage);
      if (open()) this.send({ kind: "closing" });
      reportLinkHealth("closed");
    },
  };
}
