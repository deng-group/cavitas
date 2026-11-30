import type { LinkChannel } from "./channel";
import { newSession, type LinkMessage } from "./protocol";

/** Marks a message as a link group's on a broadcast line other code may share. */
export const GROUP_ENVELOPE = "cavitas:link-group";

/** A link group's transport, and the name the other pages know this one by. */
export interface GroupTransport extends LinkChannel {
  readonly member: string;
}

interface Envelope {
  cavitas: typeof GROUP_ENVELOPE;
  from: string;
  seq: number;
  message: LinkMessage;
}

type Delivery = (envelope: Envelope) => void;

declare global {
  interface Window {
    /** The link-group lines this document listens on, by name, for a same-origin frame of the page to call directly. */
    __cavitasGroupLines?: Map<string, Set<Delivery>>;
  }
}

/** Every same-origin document of this page's frame tree, this one included. */
function samePage(): Window[] {
  const found: Window[] = [];
  const walk = (at: Window) => {
    try {
      void at.document;
    } catch {
      return;
    }
    found.push(at);
    for (let index = 0; index < at.frames.length; index += 1) walk(at.frames[index] as Window);
  };
  let top: Window = window;
  try {
    while (top.parent !== top && top.parent.document) top = top.parent;
  } catch {
    // A parent of another origin: the frames below it are the page this one can reach.
  }
  walk(top);
  return found;
}

/**
 * The line between the pages of one link group, named by the group's scope and name.
 *
 * Two routes carry every message. Frames of one page (a board's cards) are called directly, in the task the hand's
 * input ran in, so a view the hand made is drawn by every card in the same painted frame, as a split's panes draw it.
 * A `BroadcastChannel` reaches the rest of the origin (separate tabs) with no server and no relaying parent. Every
 * message carries its sender and a number, so a page that took it directly drops the broadcast copy; a page never hears
 * its own, and two boards on one origin keep apart by their scope.
 */
export function groupTransport(name: string, scope: string, receive: (message: LinkMessage, from: string) => void): GroupTransport {
  const member = newSession();
  const key = `cavitas-link-group:${scope}:${name}`;
  const line = new BroadcastChannel(key);
  const heard = new Map<string, number>();
  let seq = 0;
  let open = true;

  const take: Delivery = (envelope) => {
    if (!open || envelope.cavitas !== GROUP_ENVELOPE || envelope.from === member || !envelope.message) return;
    if ((heard.get(envelope.from) ?? 0) >= envelope.seq) return;
    heard.set(envelope.from, envelope.seq);
    receive(envelope.message, envelope.from);
  };
  line.onmessage = (event: MessageEvent) => {
    const data = event.data as Envelope | null;
    if (data && typeof data.from === "string" && typeof data.seq === "number") take(data);
  };
  const lines = (window.__cavitasGroupLines ??= new Map());
  if (!lines.has(key)) lines.set(key, new Set());
  lines.get(key)!.add(take);

  return {
    kind: "group",
    session: name,
    member,
    send(message) {
      if (!open) return;
      seq += 1;
      const envelope: Envelope = { cavitas: GROUP_ENVELOPE, from: member, seq, message };
      for (const page of samePage()) {
        try {
          for (const deliver of page.__cavitasGroupLines?.get(key) ?? []) if (deliver !== take) deliver(structuredClone(envelope));
        } catch {
          // A frame closing as it is called: the broadcast copy still reaches it if it is there.
        }
      }
      line.postMessage(envelope);
    },
    alive: () => open,
    focus: () => false,
    close() {
      if (!open) return;
      this.send({ kind: "closing" });
      open = false;
      lines.get(key)?.delete(take);
      line.close();
    },
  };
}
