import { useRef } from "react";
import { clamp } from "../lib/math";
import { PANEL_MAX, PANEL_MIN } from "./Resizer";

/**
 * The list's own right edge, dragged to set its width.
 *
 * The panel's resizer mirrored: the same wider-than-it-draws target, the same
 * write straight to the custom property during a drag, the same arrow keys, and
 * the same two limits — imported rather than restated, because two edges of one
 * window that stopped in different places would be two edges by accident.
 * It is a separate component rather than a mirrored prop on one because the two
 * differ in every sign — which edge they sit on, which way the pointer's
 * delta widens them, and which arrow key does which — and a component that
 * flipped all three from a flag would be harder to read than two that do not.
 */
export function StripResizer({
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
      aria-label="Resize the list"
      aria-valuenow={width}
      aria-valuemin={PANEL_MIN}
      aria-valuemax={PANEL_MAX}
      tabIndex={0}
      className="panel-resizer strip-resizer group relative z-10 -ml-3 w-3 shrink-0 cursor-ew-resize touch-none items-center justify-center"
      onPointerDown={(event) => {
        start.current = { x: event.clientX, width, latest: width };
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const drag = start.current;
        if (!drag) return;
        drag.latest = clamp(drag.width + event.clientX - drag.x, PANEL_MIN, PANEL_MAX);
        target.current?.style.setProperty("--strip-w", `${drag.latest}px`);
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
        onWidth(clamp(width + (event.key === "ArrowRight" ? 16 : -16), PANEL_MIN, PANEL_MAX));
      }}
    >
      <span
        aria-hidden
        className="h-10 w-[3px] rounded-full bg-ink/25 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
      />
    </div>
  );
}
