

import { DetailGroup, Detail, startsOf, DetailContext, type RowSet } from "./detail-context";
import { preparationOf, type PreparedRows } from "./prepared-rows";
import { detailSeen } from "./detail-seen";
export function detailHandle(ctx: DetailContext) {

  const looking = detailSeen(ctx);
  /** Rows whose columns came prepared, taken as they are. */
  const adopt = (kind: "atoms" | "bonds", count: number, held: NonNullable<PreparedRows["detail"]>, drawnBy: Parameters<DetailGroup["atoms"]>[1], group: { opacity: number; hides: boolean }): void => {
    const { site, radius, alpha } = held;
    const set = ctx.setOf(kind, count, { brickOf: () => held.brickOf, ...(site ? { ordered: () => ({ site, radius: radius!, alpha: alpha! }) } : {}) }, held.perBrick, drawnBy, group);
    set.start = held.start;
  };
  /** Whether columns of the rows are of this scene's bricks: another scene over the same rows numbers its own. */
  const isOurs = (held: NonNullable<PreparedRows["detail"]>): boolean => Boolean(ctx.prepared) || ctx.sets.includes(held as RowSet);
  /** `counts`, 0 where a brick holds none of the rows counted. */
  const dense = (counts: readonly number[]): Uint32Array => Uint32Array.from({ length: counts.length }, (_, brick) => counts[brick] ?? 0);

  const handle: Detail = {
    onPlan: null,
    meshes: ctx.meshes,

    group(opacity: number, hides = true): DetailGroup {
      const group = { opacity, hides };
      return {
        atoms(rows, drawnBy) {
          const prepared = preparationOf(rows);
          if (prepared.detail && isOurs(prepared.detail)) return adopt("atoms", rows.length, prepared.detail, drawnBy, group);
          const counts: number[] = [];
          rows.forEach((row) => {
            const brick = ctx.brickOf(row.site, row.offset);
            counts[brick] = (counts[brick] ?? 0) + 1;
            ctx.brickAtoms[brick] += 1;
            ctx.brickReach[brick] = Math.max(ctx.brickReach[brick], row.radius + 1);
          });
          const brickOf = () => {
            const rowBrick = new Uint32Array(rows.length);
            rows.forEach((row, at) => { rowBrick[at] = ctx.brickOf(row.site, row.offset); });
            return rowBrick;
          };
          prepared.detail = ctx.setOf("atoms", rows.length, { brickOf, ordered() {
            // Written straight into brick order, so the counting walks memory in order. A brick made
            // after this set holds none of its rows, so the order is the one sealing finds.
            const rowBrick = brickOf();
            const site = new Uint32Array(rows.length);
            const radius = new Float32Array(rows.length);
            const alpha = new Float32Array(rows.length);
            const next = startsOf(rowBrick, ctx.brickSite.length);
            rows.forEach((row, at) => {
              const to = next[rowBrick[at]]++;
              site[to] = row.site;
              radius[to] = row.radius;
              alpha[to] = row.alpha;
            });
            return { site, radius, alpha };
          } }, dense(counts), drawnBy, group);
        },
        bonds(rows, drawnBy) {
          const prepared = preparationOf(rows);
          if (prepared.detail && isOurs(prepared.detail)) return adopt("bonds", rows.length, prepared.detail, drawnBy, group);
          const counts: number[] = [];
          rows.forEach((row) => {
            const brick = ctx.brickOf(row.start, row.offset);
            counts[brick] = (counts[brick] ?? 0) + 1;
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
          prepared.detail = ctx.setOf("bonds", rows.length, { brickOf() {
            const rowBrick = new Uint32Array(rows.length);
            rows.forEach((row, at) => { rowBrick[at] = ctx.brickOf(row.start, row.offset); });
            return rowBrick;
          } }, dense(counts), drawnBy, group);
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
      return ctx.sets.reduce((sum, set) => sum + (set.kind === "atoms" ? set.count : 0), 0);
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
