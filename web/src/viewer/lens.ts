import { NO_LENS, type Lens } from "./gl/camera-math";

export { NO_LENS, type Lens };

/**
 * The scene framed in the free space beside an open panel (`frameBesidePanel`, `spec/rendering/beside-panel.md`).
 *
 * The panel floats over a full-bleed canvas, so a structure framed in the middle of the canvas stands half under it.
 * Rather than moving the camera, which is the person's and what every number on the panel is measured from, the
 * picture itself is moved in its own plane: the band the scene is framed in is mapped onto the band left of the
 * panel, scaled down where that band is too narrow to hold the framing. Closing the panel takes the move away, and the
 * scene is where it was; a pan made meanwhile is the camera's and stays. A picture is taken with no move at all.
 *
 * The move is kept per canvas, so the pointer maths (`pivot.ts`, `pick.ts`) reads the same move the picture was drawn
 * with.
 */
const lenses = new WeakMap<HTMLCanvasElement, Lens>();

/** The canvases whose framing leaves the panel to the lens: their framing band ignores it (`usableBand`). */
const besidePanel = new WeakSet<HTMLCanvasElement>();

/** The move laid over this canvas's picture now. */
export function lensOf(canvas: HTMLCanvasElement): Lens {
  return lenses.get(canvas) ?? NO_LENS;
}

/** Lay `lens` over this canvas's picture; the renderer reads it at its next fit. */
export function setLensOf(canvas: HTMLCanvasElement, lens: Lens): void {
  if (lens.scale === 1 && lens.x === 0 && lens.y === 0) lenses.delete(canvas);
  else lenses.set(canvas, lens);
}

/** Whether this canvas frames its scene without the panel, leaving the panel to the lens. */
export function framesBesidePanel(canvas: HTMLCanvasElement): boolean {
  return besidePanel.has(canvas);
}

export function setFramesBesidePanel(canvas: HTMLCanvasElement, on: boolean): void {
  if (on) besidePanel.add(canvas);
  else besidePanel.delete(canvas);
}

/**
 * The move that carries a picture framed in `band` into the part of it left of `panelLeft`, in normalised device
 * coordinates of a canvas `box`. All three are in the same CSS pixels (client coordinates).
 *
 * A framing stands back by the band's narrowness, `min(1, width / height)` (`gl/viewer-fit.ts`), so the picture is
 * scaled by the narrower band's over the wider's: a wide band beside a panel keeps its size and only moves, a band
 * squeezed narrower than it is tall shrinks the picture to fit it. The middle of `band` lands on the middle of what is
 * left. A panel that does not stand inside the band (closed, or the whole viewer) moves nothing.
 */
export function lensBeside(
  box: { left: number; width: number; height: number },
  band: { from: number; to: number },
  panelLeft: number | null,
): Lens {
  if (panelLeft === null || !(panelLeft > band.from && panelLeft < band.to)) return NO_LENS;
  const height = Math.max(1, box.height);
  const width = Math.max(1, box.width);
  const scale = Math.min(1, (panelLeft - band.from) / height) / Math.min(1, (band.to - band.from) / height);
  const before = (2 * ((band.from + band.to) / 2 - box.left)) / width - 1;
  const after = (2 * ((band.from + panelLeft) / 2 - box.left)) / width - 1;
  return { scale, x: after - scale * before, y: 0 };
}

/** The least of the scene a drawer leaves that the picture is still scaled down to fit; higher than that, the drawer goes over it. */
const LEAST_ABOVE = 160;

/**
 * The move that carries a picture framed in the whole canvas `box` into the part of it above `drawerTop`, where the panel or the list is a drawer along its foot (`fitOf` in `cover-rule.ts`): scaled to the shorter side of what is left over the canvas's own, its middle on the middle of what is left. In the same CSS pixels as `lensBeside`.
 */
export function lensAbove(box: { top: number; width: number; height: number }, drawerTop: number | null): Lens {
  if (drawerTop === null) return NO_LENS;
  const height = Math.max(1, box.height);
  const width = Math.max(1, box.width);
  const free = Math.max(LEAST_ABOVE, drawerTop - box.top);
  if (free >= height) return NO_LENS;
  return { scale: Math.min(width, free) / Math.min(width, height), x: 0, y: 1 - free / height };
}

/** A pointer at normalised device coordinates on the canvas, as the projection put it before `lens` moved the picture. */
export function unlensed(x: number, y: number, lens: Lens): { x: number; y: number } {
  return { x: (x - lens.x) / lens.scale, y: (y - lens.y) / lens.scale };
}

/** The move part of the way from `from` to `to`. */
export function lensBetween(from: Lens, to: Lens, phase: number): Lens {
  return {
    scale: from.scale + (to.scale - from.scale) * phase,
    x: from.x + (to.x - from.x) * phase,
    y: from.y + (to.y - from.y) * phase,
  };
}
