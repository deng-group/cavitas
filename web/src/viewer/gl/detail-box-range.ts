/**
 * The brick boxes' range along a direction (`Detail.boxRange`, `spec/rendering/md60.md`) found by branch and bound
 * rather than by combining and projecting every brick on every played frame. Bricks are taken in groups: the images of
 * one lattice offset whose boxes stood in one cube of `GROUP_SIDE` angstroms when the groups were made. Each group's box
 * per position slot is the union of its bricks' boxes, made again only when that slot's positions are written (once a
 * data frame). Groups of the same bricks at different offsets, as the cells of a repeat are, share one box. A frame combines the groups' boxes under the curve weights, a few hundred where there were tens of
 * thousands of bricks, and only the bricks of the groups that may hold the far or near wall are combined and projected,
 * by the very arithmetic `gl/detail-measure.ts` used for every brick. The answer is therefore the same range, within the
 * same bound: each end outside the exact atom range by at most one brick's extent along the direction, never inside it.
 * Branch and bound is a general published method (Land and Doig, 1960); its use over brick groups here is this
 * project's own construction.
 */
import { recordWork } from "../../lib/probe";
import type { DetailContext } from "./detail-context";

/** Above this many drawn atoms a frame on screen is measured from the brick boxes, not from a list of atoms. */
export const MEASURED_BY_BRICKS = 20_000;
/** The side of a group's cube, in angstroms: four bricks. */
const GROUP_SIDE = 32;
/** A staged frame's group boxes are made ahead of its swap in this many presents' parts (`boxAhead`). */
const AHEAD_PARTS = 4;
/** Searches in a row that read more than a quarter of the bricks before the groups are made again. */
const WASTEFUL = 8;
/** How far below the best wall found a group's bound may lie and still be searched: past any rounding of the two sums. */
const SLACK = 1e-9;

/**
 * The groups a range searches: group `g`'s bricks are `members[start[g]]` up to `members[start[g + 1]]`, all at
 * `offset[g]`; `unplaced` bricks had no box yet when the groups were made, and share one group an offset. Group `g`'s box
 * is box `box[g]`, that of every group of the same site bricks; `boxed[b]` is a group whose box is `b`.
 */
interface Groups { key: string; start: Int32Array; members: Int32Array; offset: Int32Array; count: number; box: Int32Array; boxed: Int32Array; unplaced: number; measured: string }

/** A brick's cube of `GROUP_SIDE`, from its box in the first measured slot that holds one, as one number; -1 where none does. */
function cubeOf(ctx: DetailContext, site: number): number {
  for (const slot of [1, 0, 2, 3]) {
    const bounds = ctx.slotBounds[slot];
    const at = site * 6;
    if (!bounds || ctx.measured[slot] < 0 || !(bounds[at] <= bounds[at + 3])) continue;
    const cell = (axis: number) => Math.floor((bounds[at + axis] + bounds[at + 3 + axis]) / 2 / GROUP_SIDE) & 0x3ff;
    return cell(0) | (cell(1) << 10) | (cell(2) << 20);
  }
  return -1;
}

/** Each brick with atoms, by its cube and its offset, as `Groups`. */
function groupsOf(ctx: DetailContext, key: string): Groups {
  const { brickSite, brickOffset, brickAtoms } = ctx;
  const byKey = new Map<string, number[]>();
  let unplaced = 0;
  for (let brick = 0; brick < brickSite.length; brick += 1) {
    if (!brickAtoms[brick]) continue;
    const cube = cubeOf(ctx, brickSite[brick]);
    if (cube < 0) unplaced += 1;
    const id = `${cube} ${brickOffset[brick]}`;
    let list = byKey.get(id);
    if (!list) byKey.set(id, (list = []));
    list.push(brick);
  }
  const lists = [...byKey.values()];
  const start = new Int32Array(lists.length + 1);
  lists.forEach((list, group) => { start[group + 1] = start[group] + list.length; });
  const members = new Int32Array(start[lists.length]);
  lists.forEach((list, group) => members.set(list, start[group]));
  const boxOf = new Map<string, number>();
  const boxed: number[] = [];
  const box = Int32Array.from(lists, (list, group) => {
    const bricks = list.map((brick) => brickSite[brick]).join();
    let at = boxOf.get(bricks);
    if (at === undefined) { boxOf.set(bricks, (at = boxed.length)); boxed.push(group); }
    return at;
  });
  return { key, start, members, offset: Int32Array.from(lists, (list) => brickOffset[list[0]]), count: lists.length, box, boxed: Int32Array.from(boxed), unplaced, measured: ctx.measured.join(",") };
}

/** The groups' boxes from one slot's brick boxes (`slotBounds`), boxes `from` to `to`: each the union of its bricks' finite boxes. */
function groupBoxes(g: Groups, brickSite: readonly number[], bounds: Float32Array, out: Float32Array, from = 0, to = g.boxed.length): void {
  for (let made = from; made < to; made += 1) {
    const to = made * 6, group = g.boxed[made];
    out.fill(Infinity, to, to + 3);
    out.fill(-Infinity, to + 3, to + 6);
    for (let k = g.start[group]; k < g.start[group + 1]; k += 1) {
      const from = brickSite[g.members[k]] * 6;
      if (!(bounds[from] <= bounds[from + 3])) continue;
      for (let axis = 0; axis < 3; axis += 1) {
        if (bounds[from + axis] < out[to + axis]) out[to + axis] = bounds[from + axis];
        if (bounds[from + 3 + axis] > out[to + 3 + axis]) out[to + 3 + axis] = bounds[from + 3 + axis];
      }
    }
  }
}
/**
 * One box's interval on each axis under the weights, from per-slot boxes at `at`: the sums of `measure`, slot by slot,
 * each rounded to float32 as its `siteBounds` held them, so a brick's wall is the very number it was.
 */
function combined(boxes: readonly Float32Array[], weights: ArrayLike<number>, at: number, out: Float32Array): void {
  out.fill(0);
  for (let slot = 0; slot < 4; slot += 1) {
    const weight = weights[slot];
    if (weight === 0) continue;
    const bounds = boxes[slot];
    for (let axis = 0; axis < 3; axis += 1) {
      const a = weight * bounds[at + axis];
      const b = weight * bounds[at + axis + 3];
      if (a < b) { out[axis] += a; out[axis + 3] += b; } else { out[axis] += b; out[axis + 3] += a; }
    }
  }
}

/**
 * The search over `ctx`'s bricks.
 * Usage: `const boxRange = boxRangeFor(ctx); boxRange(dx, dy, dz)`, wherever `gl/detail-measure.ts` read every brick.
 */
export function boxRangeFor(ctx: DetailContext) {
  let groups: Groups | null = null;
  const slotGroups = Array.from({ length: 4 }, () => new Float32Array(0));
  const groupsMeasured = [-1, -1, -1, -1];
  // Group boxes by the frame's own brick boxes (`Positions.boxes`): a data step moves frames between slots, and a frame
  // whose groups were boxed in one slot is not boxed again in the next.
  let byFrame = new WeakMap<Float32Array, Float32Array<ArrayBuffer>>();
  const cached = { dx: NaN, dy: NaN, dz: NaN, key: "", value: null as { front: number; back: number } | null };
  // The staged frame's group boxes being made ahead of its swap, part by part (`boxAhead`).
  let ahead: { frame: Float32Array; groups: Groups; into: Float32Array<ArrayBuffer>; next: number } | null = null;
  const box = new Float32Array(6);

  /**
   * Slot `slot`'s group boxes: those made for its frame's brick boxes in any slot, else made now into `own` (or a new
   * array where `own` is the wrong size or held for a frame).
   */
  const slotBoxes = (g: Groups, slot: number, own: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> => {
    const known = ctx.positions.boxes?.[slot];
    const frameOwn = known && known.length === ctx.slotBounds[slot].length ? known : null;
    const made = frameOwn ? byFrame.get(frameOwn) : undefined;
    if (made) return made;
    // A frame swapped in before its boxes were made ahead finishes them rather than starting over.
    const begun = frameOwn && ahead?.frame === frameOwn && ahead.groups === g ? ahead : null;
    const into = begun ? begun.into : frameOwn || own.length !== g.boxed.length * 6 || isHeld(own) ? new Float32Array(g.boxed.length * 6) : own;
    groupBoxes(g, ctx.brickSite, ctx.slotBounds[slot], into, begun ? begun.next : 0);
    if (begun) ahead = null;
    recordWork("boxGroups made", 1);
    if (frameOwn) { byFrame.set(frameOwn, into); heldArrays.add(into); }
    return into;
  };
  /** Arrays kept for a frame, which a slot must not write over. */
  const heldArrays = new WeakSet<Float32Array>();
  const isHeld = (boxes: Float32Array): boolean => heldArrays.has(boxes);

  /** The groups and each weighed slot's group boxes, made again where the bricks or the slot's positions changed. */
  const ready = (): Groups => {
    const key = `${ctx.brickSite.length}|${ctx.sets.length}|${ctx.siteBricks}|${ctx.offsets.length}`;
    for (let slot = 0; slot < 4; slot += 1) if (ctx.positions.weights[slot] !== 0) ctx.measureSlot(slot);
    // Groups made before every brick had a box, or whose searches read most bricks, are made again once new positions are measured.
    const stale = groups && (groups.unplaced > 0 || wasteful >= WASTEFUL) && groups.measured !== ctx.measured.join(",");
    if (stale) wasteful = 0;
    if (!groups || groups.key !== key || stale) {
      recordWork(groups ? (stale ? "boxGroups regrouped (stale)" : "boxGroups regrouped (key)") : "boxGroups grouped", 1);
      groups = groupsOf(ctx, key); groupsMeasured.fill(-1); byFrame = new WeakMap();
    }
    for (let slot = 0; slot < 4; slot += 1) {
      if (ctx.positions.weights[slot] === 0) continue;
      if (groupsMeasured[slot] === ctx.measured[slot] && slotGroups[slot].length === groups.boxed.length * 6) continue;
      slotGroups[slot] = slotBoxes(groups, slot, slotGroups[slot]);
      groupsMeasured[slot] = ctx.measured[slot];
    }
    return groups;
  };

  /**
   * Make a part of the staged frame's group boxes (`Positions.stagedBoxes`, the brick boxes it will bring to a slot),
   * a quarter of the boxes a present, so the present that swaps it in finds them made (`slotBoxes`) rather than
   * boxing every brick on top of its own work. The boxes are the ones `slotBoxes` would make: the same bricks' boxes,
   * which `measureSlot` copies into the slot. Dropped where the groups are made again.
   */
  const boxAhead = (g: Groups): void => {
    const staged = ctx.positions.stagedBoxes;
    if (!staged || staged.length !== ctx.slotBounds[1].length || byFrame.has(staged)) { ahead = null; return; }
    if (!ahead || ahead.frame !== staged || ahead.groups !== g) ahead = { frame: staged, groups: g, into: new Float32Array(g.boxed.length * 6), next: 0 };
    const end = Math.min(g.boxed.length, ahead.next + Math.ceil(g.boxed.length / AHEAD_PARTS));
    groupBoxes(g, ctx.brickSite, staged, ahead.into, ahead.next, end);
    ahead.next = end;
    if (end < g.boxed.length) return;
    byFrame.set(staged, ahead.into);
    heldArrays.add(ahead.into);
    recordWork("boxGroups ahead", 1);
    ahead = null;
  };

  /** The context's arrays a search reads, taken once a search: each `ctx` field is a getter, slow read per brick. */
  let held = { slotBounds: [] as Float32Array[], weights: new Float64Array(4) as ArrayLike<number>, brickSite: [] as number[], brickOffset: [] as number[] };
  let bounds = new Float64Array(0);
  let walls = new Float64Array(0);

  /** A brick's far (`far` true) or near wall along the direction, as `gl/detail-measure.ts` placed it; NaN where empty. */
  const wallOf = (brick: number, d: readonly number[], shift: number, far: boolean): number => {
    combined(held.slotBounds, held.weights, held.brickSite[brick] * 6, box);
    if (!(box[0] <= box[3])) return NaN;
    const pick = (axis: number) => ((d[axis] > 0) === far ? box[axis + 3] : box[axis]);
    return shift + d[0] * pick(0) + d[1] * pick(1) + d[2] * pick(2);
  };

  /** Each group's bound on the wall sought (signed so larger is further out), into `bounds`; returns the group of the largest. */
  const groupBounds = (g: Groups, d: readonly number[], shifts: readonly number[], far: boolean): number => {
    const sign = far ? 1 : -1;
    let largest = -1;
    if (walls.length !== g.boxed.length * 3) walls = new Float64Array(g.boxed.length * 3);
    for (let made = 0; made < g.boxed.length; made += 1) {
      combined(slotGroups, held.weights, made * 6, box);
      for (let axis = 0; axis < 3; axis += 1) walls[3 * made + axis] = d[axis] * box[(d[axis] > 0) === far ? axis + 3 : axis];
    }
    for (let group = 0; group < g.count; group += 1) {
      const at = 3 * g.box[group];
      const bound = sign * (shifts[g.offset[group]] + walls[at] + walls[at + 1] + walls[at + 2]);
      bounds[group] = bound === bound ? bound : Infinity;
      if (largest < 0 || bounds[group] > bounds[largest]) largest = group;
    }
    return largest;
  };

  /** The best of `best` and group `group`'s bricks' walls (signed), counting the bricks read into `searched`. */
  const searchGroup = (g: Groups, group: number, d: readonly number[], shifts: readonly number[], far: boolean, best: number): number => {
    const sign = far ? 1 : -1;
    for (let k = g.start[group]; k < g.start[group + 1]; k += 1) {
      const wall = sign * wallOf(g.members[k], d, shifts[g.offset[group]], far);
      if (wall > best) best = wall;
    }
    searched += g.start[group + 1] - g.start[group];
    return best;
  };
  let searched = 0;
  let wasteful = 0;

  /**
   * The farthest far wall (`far`) or nearest near wall over every brick: the group of the largest bound first, then every
   * group whose bound can still beat the best found.
   */
  const extreme = (g: Groups, d: readonly number[], shifts: readonly number[], far: boolean): number => {
    if (bounds.length !== g.count) bounds = new Float64Array(g.count);
    const first = groupBounds(g, d, shifts, far);
    if (first < 0) return far ? -Infinity : Infinity;
    searched = 0;
    let best = searchGroup(g, first, d, shifts, far, -Infinity);
    for (let group = 0; group < g.count; group += 1) {
      if (group === first || !(bounds[group] >= best - SLACK * (1 + Math.abs(best)))) continue;
      best = searchGroup(g, group, d, shifts, far, best);
    }
    recordWork("boxBricks", searched);
    return (far ? 1 : -1) * best;
  };

  return (dx: number, dy: number, dz: number): { front: number; back: number } | null => {
    ctx.seal();
    if (!ctx.brickSite.length) return null;
    const g = ready();
    boxAhead(g);
    const key = `${g.key}|${Array.from(ctx.positions.weights).join(",")}|${ctx.measured.join(",")}`;
    if (cached.dx === dx && cached.dy === dy && cached.dz === dz && cached.key === key) return cached.value;
    const d = [dx, dy, dz];
    held = { slotBounds: ctx.slotBounds, weights: ctx.positions.weights, brickSite: ctx.brickSite, brickOffset: ctx.brickOffset };
    const shifts = ctx.offsets.map((offset) => dx * offset[0] + dy * offset[1] + dz * offset[2]);
    const front = extreme(g, d, shifts, true);
    let read = searched;
    const back = extreme(g, d, shifts, false);
    read += searched;
    wasteful = read * 4 > g.members.length * 2 ? wasteful + 1 : 0;
    Object.assign(cached, { dx, dy, dz, key, value: front >= back ? { front, back } : null });
    return cached.value;
  };
}
