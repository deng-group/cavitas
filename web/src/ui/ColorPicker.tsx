import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { Pipette } from "lucide-react";
import { COARSE_POINTER } from "../lib/pointer";
import { portalHost, useRuntime } from "../state/runtime";

/*
 * The panel's own colour picker, in place of the system's.
 *
 * The system picker is a different program's window: a grid of a hundred and
 * forty unlabelled squares in another design language, with a "Show Colors…"
 * button that opens a third. It also differs per platform and per browser, so
 * the same setting looked different in the Mac app, in Chrome and in a
 * notebook. This one is drawn on the card every other popover in the panel
 * stands on (`.playback-rate-popover`), with the panel's hairlines, its pill
 * field and its square swatches, and it is the same everywhere.
 *
 * What it holds, top to bottom, is what choosing a colour takes and no more:
 * a field of saturation and brightness, a hue track, the exact value as hex
 * beside a before/after chip that takes the colour back, and one row of
 * starting colours (with the colours chosen lately under it once there are
 * some). No alpha: every colour here has its own opacity control beside it.
 *
 * Like the panel's sliders, nothing here moves on an arrow key; a colour is
 * swept with the pointer and set exactly in the hex field, which takes the
 * focus when the card opens so a typed value goes straight in.
 */

const WIDTH = COARSE_POINTER ? 246 : 232;
const GAP = 6;
const MARGIN = 8;

/** Seven clear, mutually distinct hues, then white, a grey and black. */
const PRESETS = [
  "#d1495b",
  "#ed8b3a",
  "#e9c46a",
  "#5aa469",
  "#2a9d8f",
  "#3f88c5",
  "#7b5bd6",
  "#ffffff",
  "#8f8f8f",
  "#000000",
];

const RECENT_KEY = "cavitas.colours.recent";
const RECENT_MAX = PRESETS.length;

interface Hsv {
  h: number;
  s: number;
  v: number;
}

function clamp(value: number, low = 0, high = 1) {
  return Math.min(high, Math.max(low, value));
}

/** Any CSS colour as `#rrggbb`, or null when it is not one. */
export function normalizeHex(input: string): string | null {
  const text = input.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(text)) {
    return `#${[...text].map((digit) => digit + digit).join("")}`.toLowerCase();
  }
  if (/^[0-9a-f]{6}$/i.test(text)) return `#${text}`.toLowerCase();
  return null;
}

function cssToHex(value: string): string {
  const hex = normalizeHex(value);
  if (hex) return hex;
  // A named or functional colour, as a caller's default may be: let the
  // browser read it rather than teaching this file every CSS colour syntax.
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return "#000000";
  context.fillStyle = "#000000";
  context.fillStyle = value;
  return normalizeHex(String(context.fillStyle)) ?? "#000000";
}

function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max ? delta / max : 0, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return `#${[f(5), f(3), f(1)].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

function readRecent(): string[] {
  try {
    const stored = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(stored) ? stored.filter((entry): entry is string => !!normalizeHex(String(entry))) : [];
  } catch {
    return [];
  }
}

function remember(hex: string) {
  try {
    const next = [hex, ...readRecent().filter((entry) => entry !== hex)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Private windows and blocked storage simply keep no history.
  }
}

/** Drag on an element, reporting the pointer as fractions of its box. */
function useDrag(onMove: (x: number, y: number) => void, onEnd: () => void) {
  const handlers = {
    onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.button !== 0) return;
      // Keeps the focus in the hex field, so the page's own keys stay quiet
      // and Escape still reaches this card.
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      handlers.onPointerMove(event, true);
    },
    onPointerMove(event: ReactPointerEvent<HTMLDivElement>, force = false) {
      if (!force && !event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const rect = event.currentTarget.getBoundingClientRect();
      onMove(clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height));
    },
    onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      event.currentTarget.releasePointerCapture(event.pointerId);
      onEnd();
    },
  };
  return {
    onPointerDown: handlers.onPointerDown,
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => handlers.onPointerMove(event),
    onPointerUp: handlers.onPointerUp,
    onPointerCancel: handlers.onPointerUp,
  };
}

function scrollingAncestor(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (overflowY === "auto" || overflowY === "scroll") return node;
  }
  return null;
}

interface EyeDropperResult {
  sRGBHex: string;
}
type EyeDropperConstructor = new () => { open(): Promise<EyeDropperResult> };

export function ColorPicker({
  value,
  onChange,
  ariaLabel,
  anchor,
  onClose,
}: {
  value: string;
  onChange(value: string): void;
  ariaLabel: string;
  /** The swatch the card drops from, which it keeps in view and returns focus to. */
  anchor: HTMLElement;
  onClose(): void;
}) {
  const runtime = useRuntime();
  const card = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [original] = useState(() => cssToHex(value));
  const [hsv, setHsv] = useState(() => hexToHsv(original));
  const [text, setText] = useState(original.slice(1));
  const [box, setBox] = useState<{ top: number; left: number; above: boolean } | null>(null);
  // Lately chosen colours that are not already among the starting ones.
  const [recent] = useState(() => readRecent().filter((entry) => !PRESETS.includes(entry)));
  const current = hsvToHex(hsv);
  const latest = useRef(current);
  latest.current = current;

  // A value changed from elsewhere (an undo, the agent channel) moves the
  // card with it; one this card just wrote is already what it shows, and
  // re-deriving the hue from it would lose the hue of a grey.
  useEffect(() => {
    const hex = cssToHex(value);
    if (hex === latest.current) return;
    setHsv(hexToHsv(hex));
    setText(hex.slice(1));
  }, [value]);

  const commit = (next: Hsv) => {
    setHsv(next);
    const hex = hsvToHex(next);
    setText(hex.slice(1));
    if (hex !== cssToHex(value)) onChange(hex);
  };

  const setHex = (hex: string) => commit(hexToHsv(hex));

  // Remembered as it closes, however it closes, so the next card offers it.
  useEffect(() => () => {
    if (latest.current !== original) remember(latest.current);
  }, []);

  const close = (refocus: boolean) => {
    onClose();
    if (refocus) anchor.focus();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  // Placed on the window, under the swatch, or over it when the room below
  // runs out; kept inside the window either side. Followed every frame while
  // open: the list it was opened from re-lays itself out under it (a
  // "changed" note appears above the row the moment a colour is set), and a
  // card left where the swatch was would stand over the swatch itself.
  useLayoutEffect(() => {
    let frame = 0;
    let last = "";
    const scroller = scrollingAncestor(anchor);
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      // Scrolled out of its list, or gone with it: a card pointing at nothing
      // closes rather than float on alone.
      const view = scroller?.getBoundingClientRect();
      if (!anchor.isConnected || (view && (rect.bottom < view.top || rect.top > view.bottom))) {
        closeRef.current(false);
        return;
      }
      const height = card.current?.offsetHeight ?? 0;
      const below = rect.bottom + GAP;
      const above = below + height > window.innerHeight - MARGIN && rect.top - GAP - height >= MARGIN;
      const next = {
        top: above ? rect.top - GAP - height : below,
        left: clamp(rect.left, MARGIN, Math.max(MARGIN, window.innerWidth - WIDTH - MARGIN)),
        above,
      };
      const key = `${next.top} ${next.left} ${next.above}`;
      if (key !== last) {
        last = key;
        setBox(next);
      }
      frame = requestAnimationFrame(place);
    };
    place();
    return () => cancelAnimationFrame(frame);
  }, [anchor]);

  // Focused once the card is placed: a field still hidden cannot take focus.
  const placed = box !== null;
  useEffect(() => {
    if (!placed) return;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [placed]);

  // It closes on a press anywhere else and on Escape. A resize or a scroll of
  // the list carries the card along with its swatch instead (above).
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.composedPath()[0] as Node;
      if (card.current?.contains(target) || anchor.contains(target)) return;
      closeRef.current(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      closeRef.current(true);
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [anchor]);

  const field2d = useDrag(
    (x, y) => commit({ h: hsv.h, s: x, v: 1 - y }),
    () => undefined,
  );
  const track = useDrag(
    (x) => commit({ ...hsv, h: Math.min(359.999, x * 360) }),
    () => undefined,
  );

  const EyeDropper = (window as unknown as { EyeDropper?: EyeDropperConstructor }).EyeDropper;
  const sample = async () => {
    if (!EyeDropper) return;
    try {
      const picked = await new EyeDropper().open();
      const hex = normalizeHex(picked.sRGBHex) ?? cssToHex(picked.sRGBHex);
      setHex(hex);
    } catch {
      // Cancelled with Escape: nothing was chosen.
    }
    field.current?.focus({ preventScroll: true });
  };

  const hue = hsvToHex({ h: hsv.h, s: 1, v: 1 });
  const typed = normalizeHex(text);

  const swatches = (colours: string[], label: string) => (
    <div role="radiogroup" aria-label={label} className="color-picker-swatches">
      {colours.map((colour) => (
        <button
          key={colour}
          type="button"
          role="radio"
          aria-checked={colour === current}
          aria-label={colour}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => setHex(colour)}
          className="color-picker-swatch"
          style={{ background: colour }}
        />
      ))}
    </div>
  );

  return createPortal(
    <div
      ref={card}
      role="dialog"
      aria-label={ariaLabel}
      className="color-picker"
      data-above={box?.above ? "true" : undefined}
      style={{ top: box?.top ?? 0, left: box?.left ?? 0, width: WIDTH, visibility: box ? "visible" : "hidden" }}
    >
      <div
        {...field2d}
        className="color-picker-field"
        style={{ backgroundColor: hue }}
        aria-hidden
      >
        <span
          className="color-picker-thumb"
          style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: current }}
        />
      </div>

      <div {...track} className="color-picker-hue" aria-hidden>
        <span className="color-picker-thumb" style={{ left: `${(hsv.h / 360) * 100}%`, top: "50%", background: hue }} />
      </div>

      <div className="flex items-center gap-2">
        <div className="color-picker-compare">
          <button
            type="button"
            aria-label={`Back to ${original}, the colour it had`}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setHex(original)}
            style={{ background: original }}
          />
          <span aria-hidden style={{ background: current }} />
        </div>
        <label className="field-input color-picker-hex">
          <span aria-hidden className="text-ink-faint">#</span>
          <input
            ref={field}
            value={text}
            spellCheck={false}
            autoComplete="off"
            maxLength={7}
            aria-label={`${ariaLabel}, as hex`}
            aria-invalid={!typed}
            onChange={(event) => {
              const next = event.target.value.replace(/^#/, "");
              setText(next);
              const hex = normalizeHex(next);
              if (hex) {
                setHsv(hexToHsv(hex));
                if (hex !== cssToHex(value)) onChange(hex);
              }
            }}
            onBlur={() => setText(current.slice(1))}
            onKeyDown={(event) => {
              if (event.key === "Enter") closeRef.current(true);
            }}
          />
        </label>
        {EyeDropper && (
          <button
            type="button"
            aria-label="Take a colour from the screen"
            onClick={sample}
            className="color-picker-tool"
          >
            <Pipette size={14} strokeWidth={1.75} aria-hidden />
          </button>
        )}
      </div>

      {swatches(PRESETS, "Starting colours")}
      {recent.length > 0 && (
        <div className="grid gap-1.5">
          <span className="text-[11px] text-ink-muted">Recent</span>
          {swatches(recent, "Colours chosen lately")}
        </div>
      )}
    </div>,
    portalHost(runtime),
  );
}
