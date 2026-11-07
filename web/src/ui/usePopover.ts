import { useEffect, useRef, useState } from "react";

export interface PopoverBox {
  top: number;
  left: number;
  width: number;
}

/**
 * A popover dropped under a button in the top-left row: where it stands, and
 * the three ways it closes — a press anywhere else, Escape, a resize.
 *
 * The playhead's cylinder runs down this same corner, and the popover opens
 * across the top of it. So the rail's own right edge is the floor the box may
 * not cross, measured rather than assumed: it is the one thing already
 * occupying the space the box would otherwise centre itself into.
 */
export function usePopover(width = 216) {
  const [box, setBox] = useState<PopoverBox | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);

  const close = () => setBox(null);
  const open = () => {
    const rect = button.current?.getBoundingClientRect();
    if (!rect) return;
    const wide = Math.min(width, window.innerWidth - 16);
    const rail = document.querySelector(".frame-rail")?.getBoundingClientRect();
    const floor = rail ? rail.right + 5 : 8;
    const centred = rect.left + rect.width / 2 - wide / 2;
    setBox({
      top: rect.bottom + 7,
      left: Math.min(Math.max(floor, centred), Math.max(floor, window.innerWidth - wide - 8)),
      width: wide,
    });
  };

  useEffect(() => {
    if (!box) return;
    const outside = (event: PointerEvent) => {
      const target = event.composedPath()[0] as Node;
      if (button.current?.contains(target) || popover.current?.contains(target)) return;
      close();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    // Capture, not bubble: the canvas under this popover handles its own
    // pointers, and a press it stops is still a press somewhere else — which is
    // the whole of what dismissing means.
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", key);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", key);
      window.removeEventListener("resize", close);
    };
  }, [box]);

  return { box, button, popover, toggle: () => (box ? close() : open()) };
}
