import type { Vec3 } from "../../types";
import type { Viewer } from "./viewer";
import { CAMERA_Z, FIELD_OF_VIEW, type View } from "./renderer";

/**
 * Frame the given solids, keeping the rotation the scene is already in.
 *
 * Each solid is four numbers in `solids`: its centre's x, y and z, then its
 * radius. Packed rather than one object a solid, so framing a million atoms
 * is one buffer rather than a million objects to collect.
 *
 * The rule is the one `Fit All` has always used, written out: the centre is the
 * middle of the bounding box, the extent is the radius of the smallest sphere
 * about that centre which contains everything, and the depth that makes a
 * sphere of that radius fill the frustum is `radius / tan(half-angle)`.
 *
 * Two things about it are worth stating because they are easy to get wrong by
 * writing something simpler.
 *
 * **The centre is the bounding box's, not the centroid.** A structure with a
 * dense slab at one end and a sparse tail at the other has a centroid inside
 * the slab, and framing about that pushes the tail off the canvas even though
 * the radius was measured correctly.
 *
 * **Everything is fitted at its own size.** Each solid contributes its centre
 * *plus its radius*, so the outermost atom's surface is inside the frame rather
 * than its centre being on the edge of it, and a cavity marker two and a half
 * angstroms across is fitted as the body it is drawn as. The renderer this
 * replaces fitted atom centres and shape envelopes by two different rules, so a
 * structure with no markers came back with its outermost spheres cut in half.
 *
 * The narrower of the two half-angles decides, so a canvas taller than it is
 * wide is limited by its width. On the ordinary landscape canvas that is the
 * vertical angle and the framing is unchanged by the term.
 *
 * The camera does not move. `distance` pulls the *scene* back, which is the
 * contract `gl/renderer.ts` sets out, so what this returns is a view vector like
 * any other and can be handed straight to `setView`.
 */
export function fitView(
  viewer: Viewer,
  solids: Float64Array,
  aspect: number,
): View | null {
  if (!solids.length) return null;
  return viewForFit(viewer, measureFit((take) => {
    for (let at = 0; at < solids.length; at += 4) take(solids[at], solids[at + 1], solids[at + 2], solids[at + 3]);
  }), aspect);
}

export interface FitSummary { centre: Vec3; radius: number }
/** The same two exact passes, with no array of every solid required between them. */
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

