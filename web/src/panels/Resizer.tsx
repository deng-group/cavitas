import { useRef } from "react";
import { clamp } from "../lib/math";

export const PANEL_MIN = 280;
export const PANEL_MAX = 560;

/**
 * The panel's own left edge, dragged to set its width.
 *
 * The target is a strip wider than the line it draws, so the edge is easy to
 * grab without putting a handle on screen; the line itself only appears under
 * the pointer. Width is written straight to the element during a drag rather
 * than round-tripped through React on every pointer move — the panel is an
 * overlay, so nothing else has to be laid out again to follow it, and the store
 * hears the final value once the pointer is let go. It is written to the same
 * custom property the stylesheet reads, never as an inline `width`, because an
 * inline width would outrank the rule that makes the panel full-screen on a
 * narrow display. Arrow keys move it too, because a pointer drag is the one
 * interaction a keyboard cannot reach.
 */
export function Resizer({
  width,
  onWidth,
  target,
}: {
  width: number;
  onWidth(value: number): void;
  target: React.RefObject<HTMLElement | null>;
}) {
  const start = useRef<{ x: number; width: number; latest: number } | null>(null);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the panel"
      aria-valuenow={width}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={PANEL_MAX}
      tabIndex={0}
      className="panel-resizer group absolute inset-y-0 left-0 z-10 flex w-3 cursor-ew-resize touch-none items-center justify-center"
      onPointerDown={(event) => {
        start.current = { x: event.clientX, width, latest: width };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const drag = start.current;
        if (!drag) return;
        drag.latest = clamp(drag.width + drag.x - event.clientX, PANEL_MIN, PANEL_MAX);
        target.current?.style.setProperty("--panel-w", `${drag.latest}px`);
      }}
      onPointerUp={() => {
        const drag = start.current;
        start.current = null;
        if (drag && drag.latest !== drag.width) onWidth(drag.latest);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        event.stopPropagation();
        onWidth(clamp(width + (event.key === "ArrowLeft" ? 16 : -16), PANEL_MIN, PANEL_MAX));
      }}
    >
      <span
        aria-hidden
        className="h-10 w-[3px] rounded-full bg-ink/25 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </div>
  );
}
