import type { Mat3, Vec3 } from "../types";

/** Positions belong to the layer's run. Images are integer lattice shifts. */
export type Anchor = { site: number; image: Vec3 } | { fractional: Vec3 } | { cartesian: Vec3 };
export interface AnchorFrame {
  matrix: Mat3;
  site?(index: number): Vec3;
}
export interface MarkerElement<T = unknown> {
  id: string;
  /** Ids in the preceding chronological frame. An empty array is an answered birth. */
  parents: readonly string[];
  anchor: Anchor;
  radius: number;
  labelAnchor?: Anchor;
  payload: T;
}
/** Placement resolved once when frame data arrives, before the drawing loop. */
export interface PreparedMarker<T = unknown> extends MarkerElement<T> {
  center: Vec3;
  labelPosition: Vec3;
  images: readonly (readonly number[])[];
}
export function resolveAnchor(anchor: Anchor, frame: AnchorFrame): Vec3 {
  if ("cartesian" in anchor) return anchor.cartesian;
  if ("fractional" in anchor) return [0, 1, 2].map(axis =>
    anchor.fractional[0] * frame.matrix[0][axis] + anchor.fractional[1] * frame.matrix[1][axis] +
    anchor.fractional[2] * frame.matrix[2][axis]) as Vec3;
  if (!frame.site) throw new Error("anchor.site requires the layer run's site positions");
  const point = frame.site(anchor.site);
  return [0, 1, 2].map(axis => point[axis] + anchor.image[0] * frame.matrix[0][axis] +
    anchor.image[1] * frame.matrix[1][axis] + anchor.image[2] * frame.matrix[2][axis]) as Vec3;
}
export function prepareMarker<T>(element: MarkerElement<T>, frame: AnchorFrame): PreparedMarker<T> {
  const center = resolveAnchor(element.anchor, frame);
  return { ...element, center, labelPosition: element.labelAnchor ? resolveAnchor(element.labelAnchor, frame) : center, images: [] };
}
