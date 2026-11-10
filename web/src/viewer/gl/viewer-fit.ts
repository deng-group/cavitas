import type { Vec3 } from "../../types";
import type { Viewer } from "./viewer";
import { CAMERA_Z, FIELD_OF_VIEW, type View } from "./renderer";

export interface FitSummary { centre: Vec3; radius: number }

/**
 * The sphere that frames the given solids: each is a centre and a radius, handed over one at a time.
 *
 * The centre is the middle of the bounding box, not the centroid: a dense slab at one end and a sparse tail at the
 * other have a centroid inside the slab, and framing about that pushes the tail off the canvas. The extent is the
 * radius of the smallest sphere about that centre which contains every solid at its own size.
 */
export function measureFit(solids: (take: (x: number, y: number, z: number, radius: number) => void) => void): FitSummary {
  const low: Vec3 = [Infinity, Infinity, Infinity];
  const high: Vec3 = [-Infinity, -Infinity, -Infinity];
  solids((x, y, z, r) => {
    low[0] = Math.min(low[0], x - r); high[0] = Math.max(high[0], x + r);
    low[1] = Math.min(low[1], y - r); high[1] = Math.max(high[1], y + r);
    low[2] = Math.min(low[2], z - r); high[2] = Math.max(high[2], z + r);
  });
  const centre: Vec3 = [
    (low[0] + high[0]) / 2,
    (low[1] + high[1]) / 2,
    (low[2] + high[2]) / 2,
  ];

  let radius = 0;
  solids((a, b, c, r) => {
    const x = a - centre[0], y = b - centre[1], z = c - centre[2];
    if (Math.sqrt(x * x + y * y + z * z) + r < radius * BELOW_ANY_REACH) return;
    const reach = Math.hypot(x, y, z) + r;
    if (reach > radius) radius = reach;
  });
  // The same floor the old framing had, so a single atom is not framed from
  // inside itself.
  radius = Math.max(radius, MINIMUM_EXTENT);
  return { centre, radius };
}

/**
 * The view that makes a fitted sphere fill the frustum, at depth `radius / tan(half-angle)`, keeping the rotation the
 * scene is already in. The narrower of the two half-angles decides, so a canvas taller than it is wide is limited by
 * its width. The camera does not move: the depth pulls the *scene* back, the contract `gl/renderer.ts` sets out.
 */
export function viewForFit(viewer: Viewer, { centre, radius }: FitSummary, aspect: number): View {
  const vertical = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);
  const horizontal = vertical * Math.max(aspect, 1e-6);
  const depth = (radius * FIT_MARGIN) / Math.max(Math.min(vertical, horizontal), 1e-6);
  const view = viewer.getView();
  return [-centre[0], -centre[1], -centre[2], CAMERA_Z - depth, view[4], view[5], view[6], view[7]];
}

/**
 * A share of the largest reach found so far below which a solid's rough reach
 * cannot be the largest.
 *
 * `Math.hypot` allocates on every call, so the framing asks it only of a solid
 * that could move the radius. The square root of the summed squares it is
 * screened with is within a few units in the last place of `Math.hypot`, far
 * inside this margin, so the radius comes out exactly as if every solid were asked.
 */
const BELOW_ANY_REACH = 1 - 1e-9;

/** The smallest scene the framing will fit, in angstroms of radius. */
const MINIMUM_EXTENT = 2.5;

/**
 * Air between what is drawn and the edge of the canvas, as a share of the fit.
 *
 * A framing that is exactly tight puts the outermost surface on the frame line,
 * where a marker's soft outskirts, an outline stroke a pixel or two wide and the
 * anti-aliasing of both have nowhere to go: the sphere reads as cut off even
 * though the solid itself is inside. A twelfth is enough air for all three and
 * small enough that nobody reaches for the zoom.
 */
const FIT_MARGIN = 1.08;

