import { useEffect } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { createStore } from "zustand/vanilla";
import { paneStore, onlyRuntime, windowRuntime, type Runtime } from "../state/runtime";
import { inPane } from "../shell/protocol";

/** How long a notice stays up. Long enough to read six words, short enough to ignore. */
const LINGER = 2200;

/** Only the last one is shown: a stack of transient messages is a log, not a notice. */
interface Notice {
  id: number;
  message: string;
  tone: "done" | "failed";
  topic?: string;
}

interface NoticeState {
  notice: Notice | null;
  show(message: string, tone: Notice["tone"], topic?: string): void;
  clear(id: number): void;
  clearTopic(topic: string): void;
}

export const useNotice = paneStore(() => createStore<NoticeState>((set, get) => ({
  notice: null,
  show: (message, tone, topic) => set({ notice: { id: Date.now(), message, tone, topic } }),
  clear: (id) => {
    if (get().notice?.id === id) set({ notice: null });
  },
  clearTopic: (topic) => {
    if (get().notice?.topic === topic) set({ notice: null });
  },
})));

/** Say that something just happened, once, without asking for an answer. */
export function notify(message: string, topic: string | undefined, runtime: Runtime = onlyRuntime()) {
  useNotice.of(inPane(runtime) ? windowRuntime() : runtime).getState().show(message, "done", topic);
}

/** Say that something just did not happen. Same shape, different glyph. */
export function notifyFailure(message: string, runtime: Runtime = onlyRuntime()) {
  useNotice.of(inPane(runtime) ? windowRuntime() : runtime).getState().show(message, "failed");
}

/** Remove the current notice when it belongs to the named part of the UI. */
export function clearNotice(topic: string, runtime: Runtime = onlyRuntime()) {
  useNotice.of(inPane(runtime) ? windowRuntime() : runtime).getState().clearTopic(topic);
}

/**
 * The one place the panel says a thing was done.
 *
 * An action whose whole result lands somewhere invisible — the clipboard — has
 * nothing on screen to show for itself, and a button that rewrites its own label
 * to say so can only be read while the pointer is still on it. This is that
 * sentence, said once, in the middle of the bottom of the window where it is out
 * of the panel's way and still inside the eye's path back to the scene.
 *
 * It is a glass pill like every other floating surface here, monochrome like
 * every other piece of state: a check for a thing done, a warning glyph for one
 * that failed, and no colour of its own to compete with the cavity swatches two
 * centimetres away. It takes no pointer events and carries no dismiss button —
 * a notice that has to be closed is a dialog, and nothing here is worth one.
 *
 * `role="status"` rather than an alert: a screen reader should hear "Copied"
 * when it reaches a pause, not over the top of whatever it is already saying.
 */
export function Notices() {
  const notice = useNotice((state) => state.notice);
  const clear = useNotice((state) => state.clear);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => clear(notice.id), LINGER);
    return () => clearTimeout(timer);
  }, [notice, clear]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-x-0 bottom-4 z-[var(--z-popover)] flex justify-center px-4"
    >
      {notice && (
        <div
          key={notice.id}
          className="animate-tab-in glass flex max-w-full items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] leading-none text-ink"
        >
          {notice.tone === "done" ? (
            <Check size={12} strokeWidth={2.25} aria-hidden className="shrink-0" />
          ) : (
            <TriangleAlert size={12} strokeWidth={2.25} aria-hidden className="shrink-0 text-danger" />
          )}
          <span className="min-w-0 truncate">{notice.message}</span>
        </div>
      )}
    </div>
  );
}
