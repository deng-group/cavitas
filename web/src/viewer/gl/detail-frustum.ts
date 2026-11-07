import type { Frustum, Sphere } from "three";
import type { DetailContext } from "./detail-context";

type Bricks = Pick<DetailContext, "brickSite" | "brickOffset" | "siteBounds" | "offsets" | "brickReach">;

/** Recheck only frustum membership: no screen projection, depth sort, burial count or row-list upload. */
export function frustumLevelsMatch(
  ctx: Bricks,
  frustum: Frustum,
  levels: Uint8Array,
  grow: number,
  sphere: Sphere,
): boolean {
  if (levels.length !== ctx.brickSite.length) return false;
  for (let brick = 0; brick < levels.length; brick += 1) {
    const at = ctx.brickSite[brick] * 6;
    const bounds = ctx.siteBounds;
    if (!(bounds[at] <= bounds[at + 3])) {
      if (levels[brick]) return false;
      continue;
    }
    const offset = ctx.offsets[ctx.brickOffset[brick]];
    sphere.center.set(
      (bounds[at] + bounds[at + 3]) / 2 + offset[0],
      (bounds[at + 1] + bounds[at + 4]) / 2 + offset[1],
      (bounds[at + 2] + bounds[at + 5]) / 2 + offset[2],
    );
    const ex = bounds[at + 3] - bounds[at];
    const ey = bounds[at + 4] - bounds[at + 1];
    const ez = bounds[at + 5] - bounds[at + 2];
    sphere.radius = Math.sqrt(ex * ex + ey * ey + ez * ez) / 2 + ctx.brickReach[brick] + grow;
    if (frustum.intersectsSphere(sphere) !== Boolean(levels[brick])) return false;
  }
  return true;
}
