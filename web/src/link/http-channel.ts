import { readingKey, type LinkChannel, type LinkReceiver } from "./channel";
import { reportLinkHealth } from "./status";
import type { LinkMessage } from "./protocol";

/**
 * The link between two pages that share nothing but a loopback port.
 *
 * A notebook frame cannot open a window in VS Code, Colab or any other host that
 * sandboxes its outputs without `allow-popups`, so the second view is a page
 * served by the session that built the scene and opened by the host on the
 * user's behalf. The two pages are then in different browsing contexts with no
 * opener relationship at all, and the only thing they both hold is the URL of
 * the server between them.
 *
 * Down is an event stream, which is one connection held open rather than a poll,
 * and which reconnects by itself when a laptop wakes or a tunnel blinks. Up is a
 * POST, batched and rate-limited, because a camera in motion would otherwise ask
 * a single-threaded Python server for sixty round trips a second and the drag
 * would stutter at both ends. `MIN_INTERVAL` is what makes it sixty readings and
 * twenty-five requests instead.
 */

/** The shortest gap between two POSTs, in milliseconds. */
const MIN_INTERVAL = 40;

export function httpChannel(
  base: string,
  session: string,
  peer: string,
  receive: LinkReceiver,
): LinkChannel {
  const root = new URL(base, window.location.href);
  const publish = new URL("publish", root).href;
  const stream = new URL(
    `events?session=${encodeURIComponent(session)}&peer=${encodeURIComponent(peer)}`,
    root,
  ).href;

  const queued: LinkMessage[] = [];
  const latest = new Map<string, LinkMessage>();
  let inFlight = false;
  let timer = 0;
  let closed = false;
  let lastPost = 0;

  reportLinkHealth("waiting");
  const source = new EventSource(stream);
  // A stream that drops is one the browser is already reopening, on its own
  // schedule and without being asked. Saying so is the whole reason the linked
  // window shows a state rather than a button.
  source.onerror = () => reportLinkHealth(closed ? "closed" : "waiting");
  source.onmessage = (event) => {
    try {
      receive(JSON.parse(event.data as string) as LinkMessage);
    } catch {
      // A frame this page cannot read is a frame from a version it predates.
      // Dropping it keeps the link running on the messages it does understand.
    }
  };

  const body = (messages: LinkMessage[]) => JSON.stringify({ session, peer, messages });

  function flush(): void {
    timer = 0;
    lastPost = Date.now();
    if (closed || inFlight) return;
    const batch = [...queued, ...latest.values()];
    queued.length = 0;
    latest.clear();
    if (!batch.length) return;
    inFlight = true;
    void fetch(publish, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body(batch),
    })
      .catch(() => undefined)
      .then(() => {
        inFlight = false;
        if (queued.length || latest.size) schedule();
      });
  }

  function schedule(): void {
    if (timer || closed) return;
    // Leading edge: the interval paces a stream of readings and has no business
    // delaying the first one after a quiet moment.
    timer = window.setTimeout(flush, Math.max(0, MIN_INTERVAL - (Date.now() - lastPost)));
  }

  function send(message: LinkMessage): void {
    if (closed) return;
    const key = readingKey(message);
    if (key) latest.set(key, message);
    else queued.push(message);
    schedule();
  }

  // The first publish can otherwise race the peer's EventSource connection:
  // the server only fans messages out to streams that have already joined.
  // Asking again once this stream is open gives either side a reliable chance
  // to answer with the full current state.
  source.onopen = () => {
    reportLinkHealth("live");
    send({ kind: "ready" });
  };

  return {
    kind: "http",
    session,
    send,
    alive() {
      return !closed;
    },
    /** A window in another application is not this page's to raise. */
    focus() {
      return false;
    },
    close() {
      if (closed) return;
      closed = true;
      reportLinkHealth("closed");
      if (timer) window.clearTimeout(timer);
      source.close();
      // The page is usually going away as this runs, and a fetch started in a
      // `pagehide` handler is cancelled with the document. A beacon is handed to
      // the browser instead and outlives it.
      //
      // Anything still waiting on the rate limit goes with it, which is what
      // carries the closing reading home: the last thing this page does is
      // report where it ended up, and that report would otherwise be sitting in
      // `latest` waiting for a timer that will never fire again.
      const farewell = body([...queued, ...latest.values(), { kind: "closing" }]);
      queued.length = 0;
      latest.clear();
      try {
        navigator.sendBeacon(publish, new Blob([farewell], { type: "application/json" }));
      } catch {
        // Nothing here is worth interrupting a page that is already closing.
      }
    },
  };
}
