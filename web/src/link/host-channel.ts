import { readingKey, type LinkChannel, type LinkReceiver } from "./channel";
import { reportLinkHealth } from "./status";
import { HOST_ENVELOPE, type LinkMessage } from "./protocol";

/**
 * The link carried by the notebook itself, for a frame that may not reach a port.
 *
 * VS Code's notebook webview declares `connect-src https:`, and a frame written
 * with `srcdoc` inherits its parent's content security policy. The viewer is
 * therefore forbidden from opening any connection to `http://127.0.0.1`, which
 * is where the session serving its linked window lives. Nothing inside the frame
 * can lift that; it is the host's policy, not a permission.
 *
 * What the frame can always do is talk to the page holding it, and that page has
 * a live channel to the kernel — the same one that started the session in the
 * first place. So every message goes up as a `postMessage`, across the kernel's
 * socket, and out to the session from Python, with the answers coming back the
 * same way. It is a slower road than a socket to a port, and it is the only one
 * that exists here.
 *
 * The rate limit is looser than the HTTP transport's for that reason: each batch
 * becomes a message on the notebook's own websocket, and a camera drag should
 * not put sixty of those on the wire per second for a mirror that reads
 * perfectly well at ten.
 */

/** The shortest gap between two batches handed to the notebook, in milliseconds. */
const MIN_INTERVAL = 100;

export function hostChannel(session: string, receive: LinkReceiver): LinkChannel {
  const queued: LinkMessage[] = [];
  const latest = new Map<string, LinkMessage>();
  let timer = 0;
  let closed = false;
  let lastPost = 0;

  const onMessage = (event: MessageEvent) => {
    if (event.source !== window.parent) return;
    const data = event.data as {
      cavitas?: string;
      kind?: string;
      session?: string;
      messages?: LinkMessage[];
    };
    if (!data || data.cavitas !== HOST_ENVELOPE || data.kind !== "relay") return;
    // The same rule `window-channel.ts` applies to what arrives over a port: a
    // batch is this link's or it is nobody's. A batch with no session at all is
    // taken, because a host older than this build sends none and has only ever
    // had one link to send it from.
    if (data.session !== undefined && data.session !== session) return;
    for (const message of data.messages ?? []) receive(message);
  };
  window.addEventListener("message", onMessage);
  // The page holding this frame is always there, so the road itself is never in
  // doubt. Whether anybody is at the far end of it is a separate question, and
  // one only an arriving message answers.
  reportLinkHealth("live");

  function post(messages: LinkMessage[]): void {
    if (!messages.length) return;
    try {
      window.parent.postMessage({ cavitas: HOST_ENVELOPE, kind: "relay", session, messages }, "*");
    } catch {
      // The page holding this one has gone. The next reading replaces this one.
    }
  }

  function flush(): void {
    timer = 0;
    lastPost = Date.now();
    if (closed) return;
    const batch = [...queued, ...latest.values()];
    queued.length = 0;
    latest.clear();
    post(batch);
  }

  return {
    kind: "host",
    session,
    send(message) {
      if (closed) return;
      const key = readingKey(message);
      if (key) latest.set(key, message);
      else queued.push(message);
      if (timer) return;
      // After a quiet moment the first reading goes straight up, and the interval
      // only ever paces a stream of them. Waiting it out unconditionally would put
      // a tenth of a second on every discrete action to smooth a drag that is not
      // happening — and this hop is the slowest of the three, so it is the one
      // where that delay is felt.
      timer = window.setTimeout(flush, Math.max(0, MIN_INTERVAL - (Date.now() - lastPost)));
    },
    alive() {
      return !closed;
    },
    /** A window in another application is not this page's to raise. */
    focus() {
      return false;
    },
    close() {
      if (closed) return;
      if (timer) window.clearTimeout(timer);
      // Sent before the flag is set, and synchronously: a `postMessage` issued
      // from a page that is unloading still arrives, so whatever was waiting on
      // the rate limit goes now rather than being dropped with the timer.
      post([...queued, ...latest.values(), { kind: "closing" }]);
      closed = true;
      reportLinkHealth("closed");
      window.removeEventListener("message", onMessage);
    },
  };
}
