

import { DetailGroup, Detail, startsOf, DetailContext } from "./detail-context";
import { preparationOf } from "./prepared-rows";
import { detailSeen } from "./detail-seen";
export function detailHandle(ctx: DetailContext) {

  const looking = detailSeen(ctx);
  const handle: Detail = {
    onPlan: null,
    meshes: ctx.meshes,

    group(opacity: number, hides = true): DetailGroup {
      const group = { opacity, hides };
      return {
        atoms(rows, drawnBy) {
          const prepared = preparationOf(rows);
          if (prepared.detail) {
            Object.assign(ctx.setOf("atoms", rows.length, prepared.detail.brickOf, drawnBy, group), prepared.detail);
            return;
          }
          const rowBrick = new Uint32Array(rows.length);
          rows.forEach((row, at) => {
            const brick = ctx.brickOf(row.site, row.offset);
            rowBrick[at] = brick;
            ctx.brickAtoms[brick] += 1;
            ctx.brickReach[brick] = Math.max(ctx.brickReach[brick], row.radius + 1);
          });
          const set = ctx.setOf("atoms", rows.length, rowBrick, drawnBy, group);
          // Written straight into brick order, so the counting walks memory in order. A brick made
          // after this set holds none of its rows, so the order is the one sealing finds.
          const site = (set.site = new Uint32Array(rows.length));
          const radius = (set.radius = new Float32Array(rows.length));
          const alpha = (set.alpha = new Float32Array(rows.length));
          const next = startsOf(rowBrick, ctx.brickSite.length);
          rows.forEach((row, at) => {
            const to = next[rowBrick[at]]++;
            site[to] = row.site;
            radius[to] = row.radius;
            alpha[to] = row.alpha;
          });
          prepared.detail = set;
        },
        bonds(rows, drawnBy) {
          const prepared = preparationOf(rows);
          if (prepared.detail) {
            Object.assign(ctx.setOf("bonds", rows.length, prepared.detail.brickOf, drawnBy, group), prepared.detail);
            return;
          }
          const rowBrick = new Uint32Array(rows.length);
          rows.forEach((row, at) => {
            const brick = ctx.brickOf(row.start, row.offset);
            rowBrick[at] = brick;
            const start = 3 * row.start;
            const end = 3 * row.end;
            const lx = ctx.reference[end] + row.endOffset[0] - ctx.reference[start] - row.offset[0];
            const ly = ctx.reference[end + 1] + row.endOffset[1] - ctx.reference[start + 1] - row.offset[1];
            const lz = ctx.reference[end + 2] + row.endOffset[2] - ctx.reference[start + 2] - row.offset[2];
            const length = Math.sqrt(lx * lx + ly * ly + lz * lz);
            // A stick reaches from its own brick to its far atom, which may be
            // in the next one; a frame may stretch it, so a margin.
            ctx.brickReach[brick] = Math.max(ctx.brickReach[brick], length * 1.25 + row.radius + Math.abs(row.lateral ?? 0) + 1);
          });
          prepared.detail = ctx.setOf("bonds", rows.length, rowBrick, drawnBy, group);
        },
        opacity(alpha) {
          group.opacity = alpha;
        },
      };
    },

    plan: ctx.plan,
    seen: looking.seen,
    prepare: ctx.prepare,
    depthRange: ctx.depthRange,
    boxRange: ctx.boxRange,
    get atoms() {
      return ctx.sets.reduce((sum, set) => sum + (set.site ? set.count : 0), 0);
    },
    values(reach) {
      ctx.widened = reach?.largest ?? 1;
      ctx.buries = !reach || (!reach.fades && reach.smallest >= 1);
    },
    second(mesh, second, on) {
      const set = ctx.sets.find((one) => one.meshes.includes(mesh));
      if (!set) return;
      set.meshes = on ? [...set.meshes, second] : set.meshes.filter((one) => one !== second);
      if (on) ctx.meshes.push(second);
      else ctx.meshes.splice(ctx.meshes.indexOf(second), 1);
      second.geometry.setDrawRange(0, mesh.geometry.drawRange.count);
    },
    full(): void {
      if (ctx.lastKey !== "full") ctx.full();
      ctx.lastKey = "full";
      ctx.lastPlan = { full: true, cost: ctx.lastPlan.whole, whole: ctx.lastPlan.whole };
    },

    dispose(): void {
      looking.stop();
      for (const set of ctx.sets) {
        set.list.texture.dispose();
        set.list.texture.image.data = new Float32Array(0);
      }
      ctx.sets.length = 0;
      ctx.meshes.length = 0;
      ctx.reference = new Float32Array(0);
      ctx.tiles = undefined;
      ctx.releaseGeometry();
    },
  };

  return handle;
}
