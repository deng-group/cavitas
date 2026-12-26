/** Whether the device's main pointer is a finger, read once as the page opens; the stylesheet asks the same of `(pointer: coarse)` (`touch.css`). */
export const COARSE_POINTER = typeof window !== "undefined" && Boolean(window.matchMedia?.("(pointer: coarse)").matches);

/** The gap between two buttons of a corner's row, in CSS pixels: the stylesheet's `--corner-gap`, under either pointer. */
export const CORNER_GAP = COARSE_POINTER ? 8 : 5;
