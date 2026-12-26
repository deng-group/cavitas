import type { Frustum } from "three";
import type { DetailContext } from "./detail-context";

type Bricks = Pick<DetailContext, "brickSite" | "brickOffset" | "siteBounds" | "offsets" | "brickReach"> & Partial<Pick<DetailContext, "widened">>;

/** `Frustum.intersectsSphere` for a sphere given by its numbers, the planes taken once: asked of every brick on every frame that turns. */
export function sphereWithin({ planes }: Frustum): (x: number, y: number, z: number, radius: number) => boolean {
  const flat = Float64Array.from(planes.flatMap(({ normal, constant }) => [normal.x, normal.y, normal.z, constant]));
  return (x, y, z, radius) => {
    for (let at = 0; at < 24; at += 4) if (flat[at] * x + flat[at + 1] * y + flat[at + 2] * z + flat[at + 3] < -radius) return false;
    return true;
  };
}

/**
 * Whether every brick meets the view, each reaching at least `reach` past its box: the box that stands
 * furthest out of each plane, at the offset that does. A repeat asks its cell's bricks and its offsets, not their product.
 */
export function everyBrickWithin({ siteBounds: bounds, offsets }: Pick<Bricks, "siteBounds" | "offsets">, { planes }: Frustum, reach: number): boolean {
  return planes.every(({ normal: { x, y, z }, constant }) => {
    let offset = Infinity, box = Infinity;
    for (const [a, b, c] of offsets) offset = Math.min(offset, x * a + y * b + z * c);
    for (let at = 0; at < bounds.length; at += 6) {
      if (!(bounds[at] <= bounds[at + 3])) continue;
      const ex = bounds[at + 3] - bounds[at], ey = bounds[at + 4] - bounds[at + 1], ez = bounds[at + 5] - bounds[at + 2];
      box = Math.min(box, (x * (bounds[at] + bounds[at + 3]) + y * (bounds[at + 1] + bounds[at + 4]) + z * (bounds[at + 2] + bounds[at + 5]) + Math.sqrt(ex * ex + ey * ey + ez * ez)) / 2);
    }
    return box + offset + constant + reach >= 0;
  });
}

/** Recheck only frustum membership: no screen projection, depth sort, burial count or row-list upload. */
export function frustumLevelsMatch(ctx: Bricks, frustum: Frustum, levels: Uint8Array, grow: number): boolean {
  // Taken once: each `ctx` field is a getter, slow to read for every brick.
  const { siteBounds: bounds, brickSite, brickOffset, offsets, brickReach, widened = 1 } = ctx;
  if (levels.length !== brickSite.length) return false;
  const within = sphereWithin(frustum);
  for (let brick = 0; brick < levels.length; brick += 1) {
    const at = brickSite[brick] * 6;
    if (!(bounds[at] <= bounds[at + 3])) {
      if (levels[brick]) return false;
      continue;
    }
    const offset = offsets[brickOffset[brick]];
    const ex = bounds[at + 3] - bounds[at];
    const ey = bounds[at + 4] - bounds[at + 1];
    const ez = bounds[at + 5] - bounds[at + 2];
    const shown = within(
      (bounds[at] + bounds[at + 3]) / 2 + offset[0],
      (bounds[at + 1] + bounds[at + 4]) / 2 + offset[1],
      (bounds[at + 2] + bounds[at + 5]) / 2 + offset[2],
      Math.sqrt(ex * ex + ey * ey + ez * ez) / 2 + brickReach[brick] * widened + grow,
    );
    if (shown !== Boolean(levels[brick])) return false;
  }
  return true;
}
