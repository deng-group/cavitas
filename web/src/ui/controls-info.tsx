

import { portalHost, useRuntime } from "../state/runtime";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

/**
 * A glyph that says what a control does, in a sentence, when asked.
 *
 * Most rows need none: the panel's rule is that a control says what it is in
 * its own label, and a page of question marks is a page of labels that failed.
 * It is for the row whose label is a term of art rather than a description —
 * a count called `top_k` in the API it mirrors — where the honest name and the
 * explanation cannot be the same three words.
 *
 * It opens on hover, on focus and on a press, because the three are the same
 * question asked by a pointer, a keyboard and a finger. What it opens is one
 * short sentence — long enough to say what the control does, short enough to
 * read without leaving the row it belongs to.
 *
 * **It is drawn on the page rather than in the panel.** The panel body is a
 * scroll container, and a scroll container clips: a box positioned inside one
 * is cut off at the edge it crosses, which is the panel's own edge a few
 * characters to the right of every glyph here. So the sentence goes through a
 * portal to the document, is placed against the glyph's measured rectangle, and
 * is held inside the window with a margin at each side. Measured rather than
 * followed — a scroll moves the glyph out from under it, so a scroll closes it.
 */
export function InfoButton({ text, of }: { text: ReactNode; of: string }) {
  const runtime = useRuntime();
  const [box, setBox] = useState<{ top: number; left: number; width: number } | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const id = useId();

  const open = () => {
    const rect = anchor.current?.getBoundingClientRect();
    if (!rect) return;
    const pane = anchor.current?.closest(".panel-pane")?.getBoundingClientRect();
    const start = pane ? pane.left + 12 : 8;
    const end = pane ? pane.right - 12 : window.innerWidth - 8;
    const width = Math.min(280, end - start);
    const centred = rect.left + rect.width / 2 - width / 2;
    setBox({
      top: rect.bottom + 6,
      left: Math.min(Math.max(start, centred), end - width),
      width,
    });
  };
  const close = () => setBox(null);

  // A tooltip placed once against a rectangle is wrong the moment that
  // rectangle moves, and nothing here is worth following: it closes instead.
  useEffect(() => {
    if (!box) return;
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [box]);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        aria-label={`What ${of} does`}
        data-python="explain"
        aria-expanded={box !== null}
        aria-describedby={box ? id : undefined}
        onClick={() => (box ? close() : open())}
        onPointerEnter={open}
        onPointerLeave={close}
        onFocus={open}
        onBlur={close}
        className={`info-button grid size-4 shrink-0 place-items-center rounded-full transition-colors duration-150 hover:text-ink-muted ${
          box ? "text-ink-muted" : "text-ink-faint"
        }`}
      >
        <Info size={12} strokeWidth={2} aria-hidden />
      </button>
      {box &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className="glass pointer-events-none fixed z-[var(--z-popover)] rounded-md px-3 py-2 text-[12px] leading-[1.45] text-ink"
            style={{ top: box.top, left: box.left, width: box.width }}
          >
            {text}
          </span>,
          portalHost(runtime),
        )}
    </>
  );
}