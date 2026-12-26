

import { recordWork } from "../../lib/probe";
import { DetailContext } from "./detail-context";
import { boxRangeFor } from "./detail-box-range";
export function detailMeasure(ctx: DetailContext) {
  let spans = new Float64Array(0);
  const place = new Float64Array(3);
  // Fog and perspective coverage ask in opposite directions. Keep both,
  // comparing exact directions: a pan changes only the caller’s translation.
  const ranges = Array.from({ length: 2 }, () => ({
    dx: NaN, dy: NaN, dz: NaN, key: "", sets: -1, bricks: -1,
    value: null as { front: number; back: number } | null,
  }));
  let nextRange = 0;


  /** Measure one texture's site-brick boxes again, if it was written since. */
  function measureSlot(slot: number): void {
    if (ctx.positions.written[slot] === ctx.measured[slot]) return;
    ctx.measured[slot] = ctx.positions.written[slot];
    const bounds = ctx.slotBounds[slot];
    const known = ctx.positions.boxes[slot];
    if (known && known.length === bounds.length) {
      bounds.set(known);
      return;
    }
    for (let brick = 0; brick < ctx.siteBricks; brick += 1) {
      bounds[brick * 6] = bounds[brick * 6 + 1] = bounds[brick * 6 + 2] = Infinity;
      bounds[brick * 6 + 3] = bounds[brick * 6 + 4] = bounds[brick * 6 + 5] = -Infinity;
    }
    const column = ctx.positions.columnOf(slot), stride = column ? 3 : 4;
    const data = column ?? ctx.positions.data[slot];
    recordWork("measureWalks", 1);
    for (let site = 0; site < ctx.sites; site += 1) {
      const at = ctx.siteBrickOf[site] * 6;
      // As the card holds them: a column written exact is rounded there.
      const x = Math.fround(data[site * stride]);
      const y = Math.fround(data[site * stride + 1]);
      const z = Math.fround(data[site * stride + 2]);
      if (x < bounds[at]) bounds[at] = x;
      if (y < bounds[at + 1]) bounds[at + 1] = y;
      if (z < bounds[at + 2]) bounds[at + 2] = z;
      if (x > bounds[at + 3]) bounds[at + 3] = x;
      if (y > bounds[at + 4]) bounds[at + 4] = y;
      if (z > bounds[at + 5]) bounds[at + 5] = z;
    }
  }

  /**
   * Every site brick's box under the weights about to be drawn.
   *
   * A site drawn is the four textures weighted, and a weight of a curve can
   * be negative, so the box is the interval sum: each texture's box scaled by
   * its weight, flipped where the weight is below zero. That contains every
   * site wherever the curve takes it, and costs a pass over the bricks rather
   * than over the sites — the sites are measured only when a texture is
   * written, which during playback is once a data frame, not once a display
   * frame.
   */
  function measure(): boolean {
    const weights = ctx.positions.weights;
    for (let slot = 0; slot < 4; slot += 1) if (weights[slot] !== 0) measureSlot(slot);
    const key = `${weights.join(",")}|${ctx.measured.join(",")}`;
    if (key === ctx.combined) return false;
    ctx.combined = key;
    recordWork("measureCombined", ctx.siteBricks);
    // Slot by slot over every brick, each axis's interval scaled by the weight and flipped below zero: the same sums,
    // in the same order, as brick by brick, in a loop the engine keeps tight.
    const combined = ctx.siteBounds;
    const end = ctx.siteBricks * 6;
    const slotBounds = ctx.slotBounds;
    combined.fill(0, 0, end);
    for (let slot = 0; slot < 4; slot += 1) {
      const weight = weights[slot];
      if (weight === 0) continue;
      const bounds = slotBounds[slot];
      for (let at = 0; at < end; at += 6) {
        for (let axis = at; axis < at + 3; axis += 1) {
          const a = weight * bounds[axis];
          const b = weight * bounds[axis + 3];
          if (a < b) { combined[axis] += a; combined[axis + 3] += b; } else { combined[axis] += b; combined[axis + 3] += a; }
        }
      }
    }
    return true;
  }

  /**
   * How far the drawn atoms reach along one direction: the largest and the
   * smallest of `direction · centre` over every atom row, exactly.
   *
   * What the fog measures the structure's own thickness with, and the one
   * thing it needed every atom's position for on every frame. A brick's box
   * says where its atoms can be; every atom of the brick whose box reaches
   * furthest is at least that brick's near wall, so only bricks reaching past
   * that wall can hold the extreme, and only their atoms are placed.
   */
  function depthRange(dx: number, dy: number, dz: number): { front: number; back: number } | null {
    ctx.seal();
    measure();
    const count = ctx.brickSite.length;
    if (!count) return null;
    for (const cached of ranges) {
      if (cached.dx === dx && cached.dy === dy && cached.dz === dz && cached.key === ctx.combined
        && cached.sets === ctx.sets.length && cached.bricks === count) { recordWork("depthHits", 1); return cached.value; }
    }
    recordWork("depthBricks", count);
    let sitesRead = 0;
    let frontFloor = -Infinity;
    let backCeiling = Infinity;
    if (spans.length !== count * 2) spans = new Float64Array(count * 2);
    for (let brick = 0; brick < count; brick += 1) {
      const at = ctx.brickSite[brick] * 6;
      if (!(ctx.siteBounds[at] <= ctx.siteBounds[at + 3]) || !brickAtomCount(brick)) {
        spans[brick * 2] = Infinity;
        spans[brick * 2 + 1] = -Infinity;
        continue;
      }
      const offset = ctx.offsets[ctx.brickOffset[brick]];
      const shift = dx * offset[0] + dy * offset[1] + dz * offset[2];
      let low = shift;
      let high = shift;
      low += Math.min(dx * ctx.siteBounds[at], dx * ctx.siteBounds[at + 3]) + Math.min(dy * ctx.siteBounds[at + 1], dy * ctx.siteBounds[at + 4]) + Math.min(dz * ctx.siteBounds[at + 2], dz * ctx.siteBounds[at + 5]);
      high += Math.max(dx * ctx.siteBounds[at], dx * ctx.siteBounds[at + 3]) + Math.max(dy * ctx.siteBounds[at + 1], dy * ctx.siteBounds[at + 4]) + Math.max(dz * ctx.siteBounds[at + 2], dz * ctx.siteBounds[at + 5]);
      spans[brick * 2] = low;
      spans[brick * 2 + 1] = high;
      if (low > frontFloor) frontFloor = low;
      if (high < backCeiling) backCeiling = high;
    }
    let front = -Infinity;
    let back = Infinity;
    for (let brick = 0; brick < count; brick += 1) {
      const low = spans[brick * 2];
      const high = spans[brick * 2 + 1];
      if (high < frontFloor && low > backCeiling) continue;
      const offset = ctx.offsets[ctx.brickOffset[brick]];
      const shift = dx * offset[0] + dy * offset[1] + dz * offset[2];
      for (const set of ctx.sets) {
        if (set.kind !== "atoms") continue;
        sitesRead += set.start[brick + 1] - set.start[brick];
        const { site, start } = set;
        for (let at = start[brick]; at < start[brick + 1]; at += 1) {
          ctx.positions.siteAt(site![at], place);
          const depth = dx * place[0] + dy * place[1] + dz * place[2] + shift;
          if (depth > front) front = depth;
          if (depth < back) back = depth;
        }
      }
    }
    recordWork("depthSites", sitesRead);
    const value = front >= back ? { front, back } : null;
    const cached = ranges[nextRange];
    cached.dx = dx; cached.dy = dy; cached.dz = dz;
    cached.key = ctx.combined; cached.sets = ctx.sets.length; cached.bricks = count;
    cached.value = value;
    nextRange = 1 - nextRange;
    return value;
  }

  /**
   * How far the drawn atoms can reach along one direction, read from the brick boxes alone (the stream's tile boxes,
   * `measureSlot`): the largest far wall and the smallest near wall over every brick that holds atoms. It contains the
   * exact range of `depthRange` and differs from it by at most one brick box's extent along the direction, and it reads
   * no position. Searched by brick groups (`gl/detail-box-range.ts`), so a played frame combines a few hundred group
   * boxes and a few groups' bricks, not every brick (`spec/rendering/md60.md`).
   */
  const boxRange = boxRangeFor(ctx);

  function brickAtomCount(brick: number): number {
    return ctx.brickAtoms[brick];
  }
return {
    measureSlot: { enumerable: true, get: () => measureSlot },
    measure: { enumerable: true, get: () => measure },
    depthRange: { enumerable: true, get: () => depthRange },
    boxRange: { enumerable: true, get: () => boxRange },
    brickAtomCount: { enumerable: true, get: () => brickAtomCount }
};
}
