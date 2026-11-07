import { htmlBoot } from "./html-boot";
/**
 * Where the viewer's memory is kept, and how it is reached from inside a frame.
 *
 * Everything the viewer remembers lives under one key, as one JSON record. One
 * key rather than one per scene because this page usually cannot reach storage
 * at all and has to ask the window holding it: a single record is a single
 * question, a single answer and a single write, whereas a key per scene would
 * make every one of those a conversation.
 *
 * A page served over HTTP is an ordinary same-origin document and simply uses
 * `localStorage`. A page shown in a notebook is not: it is an iframe sandboxed
 * without `allow-same-origin`, so its origin is opaque and touching
 * `localStorage` throws. Two routes cover that, and both end at the parent's
 * storage rather than at this frame's.
 *
 * injection
 *   The widget builds the frame itself, so it can read the record first and
 *   write it into the page ahead of the application. Nothing is asked for and
 *   nothing arrives late — the memory is simply already there.
 *
 * handshake
 *   A frame written as plain HTML is already loading by the time anything on
 *   the page could inject into it, so it asks instead, and applies the answer
 *   when it comes. The answer arrives in a tick or two, long before 3Dmol has
 *   finished loading and the scene has been framed. If nobody answers — an
 *   untrusted notebook strips the script that would have — the viewer opens on
 *   its defaults, which is what it did before any of this existed.
 *
 * See `cavitas/studio/transport.py` for the other half of both.
 */

/**
 * One record, under one key.
 *
 * The key is not bumped for a change of shape that can be read: the notebook
 * routes below hand this page whatever the parent holds under this one name,
 * and a page with an opaque origin cannot go and look under an older one. A
 * record from an earlier shape is therefore translated where the shape is
 * described, in `state/memory.ts`, and written back in the current one.
 */
export const STATE_KEY = "cavitas:viewer-state:v3";

/** The device profile as the first two releases wrote it, read once and dropped. */
const LEGACY_SETTINGS_KEY = "cavitas:viewer-settings:v2";
const LEGACY_VIEWPOINT_KEY = "cavitas:viewpoint:v1";

/** How long a value has to stop changing before it is written. */
const WRITE_DELAY = 300;

/** When the parent is asked again, in milliseconds from start-up. */
const RECALL_ATTEMPTS = [0, 60, 240];

let pending: unknown = undefined;
let timer = 0;
let lastWrite = 0;
let reached = false;
/** What this page last put away, so its own write does not come back as news. */
let mine: string | null = null;

function parsed(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function fromLocalStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The record as the first two releases wrote it, read as one this one can use.
 *
 * Only the device profile survives the move, because it is the only thing those
 * releases kept: per-cavity edits, poses and the camera were all thrown away on
 * every reload, so there is nothing of them to carry forward.
 */
function migrated(): unknown {
  const legacy = parsed(fromLocalStorage(LEGACY_SETTINGS_KEY)) as {
    version?: number;
    enabled?: boolean;
    settings?: unknown;
  } | null;
  if (!legacy || legacy.version !== 2 || typeof legacy.enabled !== "boolean") return null;
  return { version: 4, enabled: legacy.enabled, settings: legacy.settings ?? {} };
}

/**
 * Whatever the page was opened knowing, without asking anyone.
 *
 * `reached` records whether that answer is the real one. A page that could read
 * its own storage, and a page the widget injected into, both know where they
 * stand; a sandboxed frame with nothing injected knows nothing yet and has to
 * ask, which is what `whenStoredArrives` is for.
 */
export function readStored(): unknown {
  const injected = htmlBoot<unknown>("__CAVITAS_STATE__");
  if (htmlBoot("__CAVITAS_STATE__") !== undefined) {
    reached = true;
    return typeof injected === "string" ? parsed(injected) : null;
  }
  try {
    // Read rather than probed: a frame with an opaque origin throws on the
    // property itself, so reaching it at all is the test.
    const stored = window.localStorage.getItem(STATE_KEY);
    reached = true;
    return stored === null ? migrated() : parsed(stored);
  } catch {
    return null;
  }
}

/**
 * Ask the window holding this one for the record, and deliver it when it comes.
 *
 * Does nothing at all when this page already knows where it stands, or when it
 * is not in a frame. The question is repeated a couple of times because the
 * parent's listener and this frame's first script race, and the frame usually
 * wins; each attempt is one small message, and the first answer ends them.
 */
export function whenStoredArrives(deliver: (record: unknown) => void): void {
  if (reached || !window.parent || window.parent === window) return;
  let answered = false;
  const timers: number[] = [];
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { cavitas?: string; key?: string; value?: unknown } | null;
    if (answered || data?.cavitas !== "memory" || data.key !== STATE_KEY) return;
    answered = true;
    reached = true;
    for (const handle of timers) window.clearTimeout(handle);
    window.removeEventListener("message", onMessage);
    deliver(typeof data.value === "string" ? parsed(data.value) : null);
  };
  window.addEventListener("message", onMessage);
  for (const delay of RECALL_ATTEMPTS) {
    timers.push(
      window.setTimeout(() => {
        if (!answered) window.parent.postMessage({ cavitas: "recall", key: STATE_KEY }, "*");
      }, delay),
    );
  }
}

/**
 * Hear about a record written somewhere other than this page, as it is written.
 *
 * The panel is set up once and shown in as many viewers as a notebook has
 * cells, so a slider moved in one of them is an instruction to all of them. A
 * frame cannot see another frame, so both routes go through the document that
 * holds them: the parent relays every write it is handed on to the other
 * frames, and a page that owns its origin also hears the browser's own
 * `storage` event from the viewer's other tabs.
 *
 * A page's own write comes back to it by neither route in practice, and is
 * dropped by value if it ever does, so adopting can never fight typing.
 */
export function whenStoredChanges(deliver: (record: unknown) => void): void {
  // Said once, so the document holding this frame can find it however the host
  // put it on the page; see the relay in `cavitas/studio/transport.py`.
  if (window.parent && window.parent !== window) window.parent.postMessage({ cavitas: "hello", key: STATE_KEY }, "*");
  window.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as { cavitas?: string; key?: string; value?: unknown } | null;
    if (data?.cavitas !== "memory" || data.key !== STATE_KEY) return;
    const text = typeof data.value === "string" ? data.value : null;
    if (text === null || text === mine) return;
    deliver(parsed(text));
  });
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key !== STATE_KEY || event.newValue === null || event.newValue === mine) return;
    deliver(parsed(event.newValue));
  });
}

function commit(): void {
  window.clearTimeout(timer);
  timer = 0;
  if (pending === undefined) return;
  lastWrite = Date.now();
  const value = JSON.stringify({ ...(pending as object), writtenAt: lastWrite });
  pending = undefined;
  mine = value;
  try {
    window.localStorage.setItem(STATE_KEY, value);
    window.localStorage.removeItem(LEGACY_SETTINGS_KEY);
    window.localStorage.removeItem(LEGACY_VIEWPOINT_KEY);
    return;
  } catch {
    // A sandboxed notebook frame delegates storage to its trusted parent.
  }
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ cavitas: "storage", key: STATE_KEY, value }, "*");
  }
}

/**
 * Put one whole record away.
 *
 * The first change is committed immediately, so a closing window cannot lose a
 * one-click edit. Anything inside the short window after it — the fifty frames
 * of a slider drag, or of a camera being swung round — is coalesced into the
 * last state reached, and committed when the window ends.
 */
export function writeStored(record: unknown): void {
  pending = record;
  if (timer) return;
  const remaining = WRITE_DELAY - (Date.now() - lastWrite);
  if (remaining <= 0) {
    commit();
    return;
  }
  timer = window.setTimeout(commit, remaining);
}

/** Whether a write is waiting out its short window, not yet put away. */
export function writeQueued(): boolean {
  return pending !== undefined;
}

/** Commit a queued write before this document is put away. */
export function flushStored(): void {
  commit();
}
