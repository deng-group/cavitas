/**
 * Which directions the axis display draws, and where its square stands.
 *
 * One rule for the screen and for a saved picture, so the two cannot disagree:
 * both hand `axesPlacement` the canvas, the lattice box as it lands on it, and
 * the `axes` setting, and draw the square it returns.
 */
import type { LatticeDocument, Repeat, Settings, Vec3 } from "../types";
import { cellOffset } from "../lib/math";
import { repeatRange } from "../lib/cells";
import { cellOrigin } from "./origin";

export type AxesSetting = Settings["axes"];

export interface Square {
  /** The square's top-left corner and side, in CSS pixels of the canvas. */
  left: number;
  top: number;
  size: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const unit = (vector: Vec3): Vec3 => {
  const length = Math.hypot(...vector) || 1;
  return vector.map((value) => value / length) as Vec3;
};

/** The three world directions drawn, and what each is called. */
export function axesBasis(lattice: LatticeDocument, axes: AxesSetting): { names: string[]; directions: Vec3[] } {
  if (axes.labels === "xyz") {
    return { names: ["x", "y", "z"], directions: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] };
  }
  if (axes.labels === "abc") {
    return { names: ["a", "b", "c"], directions: lattice.matrix.map((row) => unit(row as Vec3)) };
  }
  return {
    names: axes.labels.map((entry) => entry.label),
    directions: axes.labels.map((entry) => unit(cellOffset(lattice.matrix, entry.vector as Vec3))),
  };
}

/** The eight corners of the drawn block of cells, in world coordinates. */
export function blockCorners(
  lattice: LatticeDocument,
  settings: Pick<Settings, "repeat" | "window">,
): Vec3[] {
  const origin = cellOrigin(settings);
  const span = (["a", "b", "c"] as const).map((axis, index) => {
    const range = repeatRange((settings.repeat as Repeat)[axis]);
    return [range[0] + origin[index], range[range.length - 1] + 1 + origin[index]];
  });
  const corners: Vec3[] = [];
  for (const u of span[0]) for (const v of span[1]) for (const w of span[2]) {
    corners.push(cellOffset(lattice.matrix, [u, v, w]));
  }
  return corners;
}

export function boundsOf(points: readonly { x: number; y: number }[]): Rect {
  return {
    left: Math.min(...points.map((point) => point.x)),
    top: Math.min(...points.map((point) => point.y)),
    right: Math.max(...points.map((point) => point.x)),
    bottom: Math.max(...points.map((point) => point.y)),
  };
}

/**
 * Where the display's square stands.
 *
 * `box` is the lattice block on screen, and `point` the anchor point on screen;
 * either may be null when there is nothing to measure yet, and the square then
 * falls back to the picture's own corner at its pixel size.
 */
export function axesPlacement(
  canvas: { width: number; height: number },
  axes: AxesSetting,
  box: Rect | null,
  point: { x: number; y: number } | null,
): Square {
  const size =
    axes.unit === "box" && box ? axes.size * Math.hypot(box.right - box.left, box.bottom - box.top) : axes.unit === "box" ? 112 : axes.size;
  const left = axes.corner.endsWith("left");
  const top = axes.corner.startsWith("top");
  if (axes.anchor === "point" && point) {
    return { left: point.x - size / 2, top: point.y - size / 2, size };
  }
  if (axes.anchor === "box" && box) {
    return {
      left: left ? box.left - axes.margin - size : box.right + axes.margin,
      top: top ? box.top : box.bottom - size,
      size,
    };
  }
  return {
    left: left ? axes.margin : canvas.width - axes.margin - size,
    top: top ? axes.margin : canvas.height - axes.margin - size,
    size,
  };
}
