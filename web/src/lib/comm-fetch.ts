import { htmlBoot } from "../state/html-boot";
/**
 * A streamed run's pieces asked of the kernel over the notebook widget's comm, for a page whose kernel's served
 * route is out of reach: a remote kernel with no port forward. The widget around this frame forwards each ask to
 * the kernel and posts each answer back as transferred buffers (`cavitas/studio/comm_pieces.py`), the same bytes
 * the served route sends, inflated here as the browser inflates the served route's.
 *
 * A kernel whose comm messages wait for the running cell says so (`busy`), and until the cell ends every piece is
 * asked of the served route as well, the first answer taken; a piece the served route cannot reach stays asked of
 * the comm, which answers once the cell ends.
 */

type Fetch = (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>;

/** How long a piece waits for the comm between cells before it is given up, so a dropped message does not hold a request. */
const GIVE_UP_MS = 60_000;

interface Waiting {
  path: string;
  signal: AbortSignal;
  served: Fetch;
  done: (bytes: ArrayBuffer | null) => void;
  timer: number;
  racing: boolean;
}

interface Answer {
  cavitas?: string;
  busy?: boolean;
  ids?: number[];
  status?: number[];
  bytes?: ArrayBuffer[];
}

const waiting = new Map<number, Waiting>();
let asked = 0;
let busy = false;
let listening = false;
let outbox: { ask: [number, string][]; cancel: number[] } | null = null;

function inNotebook(): boolean {
  return htmlBoot("__CAVITAS_PIECES__") === "comm" && window.parent !== window;
}

/**
 * Asks and cancels gathered for this long go as one message. Each comm message costs the kernel a turn of its
 * interpreter lock, and the stream asks for one piece as each arrives: at a million sites a seek is 272 asks.
 */
const GATHER_MS = 8;

/** Every ask and cancel of the last few milliseconds, as one message. */
function send(kind: "ask" | "cancel", entry: [number, string] | number): void {
  if (!outbox) {
    outbox = { ask: [], cancel: [] };
    window.setTimeout(() => {
      window.parent.postMessage({ cavitas: "pieces", ...outbox }, "*");
      outbox = null;
    }, GATHER_MS);
  }
  if (kind === "ask") outbox.ask.push(entry as [number, string]);
  else outbox.cancel.push(entry as number);
}

function settle(id: number, bytes: ArrayBuffer | null): void {
  const piece = waiting.get(id);
  if (!piece) return;
  waiting.delete(id);
  window.clearTimeout(piece.timer);
  piece.done(bytes);
}

/** Ask the served route for a piece beside the comm, and take its answer if it has one. */
function race(id: number): void {
  const piece = waiting.get(id);
  if (!piece || piece.racing) return;
  piece.racing = true;
  void piece.served(piece.path, piece.signal).then((bytes) => {
    if (!bytes || !waiting.has(id)) return;
    send("cancel", id);
    settle(id, bytes);
  });
}

function giveUpLater(id: number): number {
  return window.setTimeout(() => {
    const piece = waiting.get(id);
    if (piece && busy) piece.timer = giveUpLater(id);
    else settle(id, null);
  }, GIVE_UP_MS);
}

/** A piece's bytes, out of gzip's wrapping if they are in it. */
async function inflated(bytes: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return bytes;
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

function hear(event: MessageEvent): void {
  if (event.source !== window.parent) return;
  const data = event.data as Answer;
  if (data?.cavitas !== "pieces") return;
  if (typeof data.busy === "boolean") {
    busy = data.busy;
    if (busy) for (const id of [...waiting.keys()]) race(id);
    return;
  }
  (data.ids ?? []).forEach((id, at) => {
    if (!waiting.has(id)) return;
    if (data.status?.[at] !== 200 || !data.bytes?.[at]) return settle(id, null);
    inflated(data.bytes[at]).then(
      (bytes) => settle(id, bytes),
      () => settle(id, null),
    );
  });
}

/** Fetch pieces over the comm when this page is a notebook widget's frame, and through `served` otherwise; null outside a notebook. */
export function commFetcher(doc: { token: string }, served: Fetch): Fetch | null {
  if (!inNotebook()) return null;
  if (!listening) {
    window.addEventListener("message", hear);
    listening = true;
  }
  return (path, signal) =>
    new Promise((done) => {
      asked += 1;
      const id = asked;
      waiting.set(id, { path, signal, served, done, timer: giveUpLater(id), racing: false });
      signal.addEventListener(
        "abort",
        () => {
          if (!waiting.has(id)) return;
          send("cancel", id);
          settle(id, null);
        },
        { once: true },
      );
      send("ask", [id, `${doc.token}/${path}`]);
      if (busy) race(id);
    });
}
