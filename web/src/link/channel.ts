import type { LinkMessage } from "./protocol";

/**
 * One way of carrying the link protocol, whatever that way happens to be.
 *
 * Three exist today. `windowChannel` is a direct `postMessage` pair between an
 * opener and its popup: no server, no latency worth measuring, and no way to
 * exist at all in a host that forbids pop-ups. `httpChannel` is an event stream
 * down and a batched POST up against the loopback session server, which is how
 * a page served by that session talks to it. `hostChannel` is neither: it hands
 * every message to the page holding this frame, which carries it to the kernel
 * and back out to the session.
 *
 * That third one exists because of one line in VS Code's notebook webview:
 * `connect-src https:`. A frame written with `srcdoc` inherits its parent's
 * content security policy, so the viewer inherits that restriction, and a
 * loopback session on `http://127.0.0.1` is not reachable from inside the frame
 * at all — not by fetch, not by an event stream, not by pointing an iframe at
 * it. The kernel's own message channel is the only route left between a notebook
 * and a window outside it, so the kernel relays. A desktop shell's channel would
 * be a fourth file of this shape and nothing else would move.
 *
 * `alive` and `focus` are the two questions a transport can answer differently
 * rather than capabilities every transport must have. A window channel knows
 * whether its peer is closed and can raise it; an HTTP channel knows neither,
 * because the peer is a window in another application entirely.
 */
export interface LinkChannel {
  readonly kind: "window" | "http" | "host" | "group";
  readonly session: string;
  /** Queue one message for the peer. Never blocks and never throws. */
  send(message: LinkMessage): void;
  /** Whether this transport still believes it has a peer. */
  alive(): boolean;
  /** Bring the peer forward if this transport can, and say whether it did. */
  focus(): boolean;
  /** Say goodbye if there is a way to, and stop listening. */
  close(): void;
}

/** What a transport does with each message it receives, in arrival order. */
export type LinkReceiver = (message: LinkMessage) => void;

/**
 * The messages worth replacing rather than queueing.
 *
 * A camera in motion produces one of these per animation frame and only the
 * last is worth anything: the peer draws where the camera *is*, not the path it
 * took. The same holds for a scene reading while a slider is being dragged.
 * Everything else — arriving, leaving, a full state — is an event rather than a
 * value, and events are kept in the order they happened.
 */
export const LAST_WINS: ReadonlySet<LinkMessage["kind"]> = new Set(["camera", "scene", "page", "motion", "view"]);

/**
 * What a reading replaces: the last of its kind, and for a split page's view,
 * the last of that pane's. Null for an event, which replaces nothing. The same
 * key as `coalesce` in `cavitas/studio/session.py`.
 */
export function readingKey(message: LinkMessage): string | null {
  // One pane's own reading, carried for it by the page: replaced only by that
  // pane's next reading of the same kind, and never when it is an event.
  if (message.kind === "pane") {
    const inner = readingKey(message.message);
    return inner === null ? null : `pane:${message.pane}:${inner}`;
  }
  if (!LAST_WINS.has(message.kind)) return null;
  return "pane" in message ? `${message.kind}:${message.pane}` : message.kind;
}
