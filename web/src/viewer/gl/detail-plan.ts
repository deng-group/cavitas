
import { Frustum, Matrix4, Sphere, Vector3, type ShaderMaterial } from "three";

import { everyBrickWithin, frustumLevelsMatch, sphereWithin } from "./detail-frustum";
import { FLOOR } from "./budget";
import { burialFor, worthFor } from "./buried";
import { HIDDEN_PIXELS } from "./primitives";
import { cornersOf, sendList } from "./instances";
import { listsOf } from "./detail-geometry";

import { addPhase, timed } from "../../lib/present-profile";
import { probe as profile, recordPlan, recordPlanMiss, recordWork } from "../../lib/probe";
import { LEVEL, BUCKETS, PER_ROW, MOTION, CHECK_PLAN, DetailView, DetailPlan, DetailContext } from "./detail-context";
import { yieldPage } from "../../lib/yield-page";
export function detailPlan(ctx: DetailContext) {

  /** The bricks the lists on the card were written for; null while every row is drawn. */
  let listedLevels: Uint8Array | null = null;

  function full(): void {
    listedLevels = null;
    for (const set of ctx.sets) {
      for (const mesh of set.meshes) {
        const material = mesh.material as ShaderMaterial;
        material.uniforms.listed.value = 0;
        mesh.geometry.setDrawRange(0, set.count * cornersOf(mesh));
      }
    }
  }

  const frustum = new Frustum();

  const modelView = new Matrix4();

  const clip = new Matrix4();

  const probe = new Sphere(new Vector3(), 0);

  const burial = burialFor();

  const worth = worthFor();

  let perRow = PER_ROW;

  const place = new Float64Array(3);
  const screenAt = new Float64Array(2);

  let levels = new Uint8Array(0);

  let near = new Float64Array(0);

  let order = new Uint32Array(0);

  // Keep projected minima/maxima in double precision: inward float32 rounding could skip a touched cell.
  let screen = new Float64Array(0);

  let lastKey = "";

  let lastPlan: DetailPlan = { full: true, cost: 0, whole: 0 };

  let sorted = new Uint32Array(0);

  const tally = new Uint32Array(BUCKETS + 1);

  /**
   * The first `count` bricks of `bricks`, reordered by a bucket in
   * `[0, BUCKETS)`, stably, in place.
   *
   * A counting sort, because the order need not be exact — a brick counted a
   * bucket late only hides less — and a comparison sort of every brick was
   * most of a frame at a million sites.
   */
  function byBucket(bricks: Uint32Array, count: number, bucket: (brick: number) => number): Uint32Array {
    if (sorted.length < bricks.length) sorted = new Uint32Array(bricks.length);
    tally.fill(0);
    for (let at = 0; at < count; at += 1) tally[bucket(bricks[at]) + 1] += 1;
    for (let at = 1; at <= BUCKETS; at += 1) tally[at] += tally[at - 1];
    for (let at = 0; at < count; at += 1) sorted[tally[bucket(bricks[at])]++] = bricks[at];
    bricks.set(sorted.subarray(0, count));
    return bricks.subarray(0, count);
  }

  /** The camera, canvas and meshes the last plan was made for, its boxes, and whether it left a brick out as buried. */
  let keptFor = "";
  let cameraStyle = "";
  let keptStyle = "";

  let keptBounds = new Float32Array(0);

  let keptBuried = true;

  let keptLevels = new Uint8Array(0);

  let keptFull = false;

  /** What the kept plan's frustum test was grown by, and the positions (`measure`'s key) the last plan was made at. */
  let keptGrow = 0;

  /** The least any brick's rows reach past its box, where the kept plan draws every brick; else null. */
  let keptReach: number | null = null;

  let plannedFor = "";

  let growing = 0;

  let keptMade: DetailPlan = { full: true, cost: 0, whole: 0 };

  /**
   * Whether the last plan still holds for this frame: the camera and canvas the same, nothing left out as buried
   * (the atoms in front have moved), and either nothing left out at all, so every row is drawn, or no brick's box
   * moved further than the frustum test allowed for (`MOTION`). While a run plays under a still camera, the atoms
   * move and the plan stays: every brick drawn is drawn whole, and drawing one more brick than needed draws the
   * same picture.
   */
  function holds(cameraKey: string): boolean {
    if (keptBuried || cameraStyle !== keptStyle) return false;
    if (cameraKey !== keptFor) {
      ctx.measure();
      if (keptBounds.length !== ctx.siteBounds.length) return false;
      frustum.setFromProjectionMatrix(clip);
      if (!(keptReach !== null && everyBrickWithin(ctx, frustum, keptReach * ctx.widened + keptGrow)) && !frustumLevelsMatch(ctx, frustum, keptLevels, keptGrow)) return false;
      // This is the same geometric selection a fresh frustum pass would make now.
      keptFor = cameraKey;
      keptBounds.set(ctx.siteBounds);
      return true;
    }
    if (keptFull) return true;
    ctx.measure();
    const { siteBounds } = ctx;
    if (keptBounds.length !== siteBounds.length) return false;
    for (let at = 0; at < siteBounds.length; at += 1) {
      const moved = Math.abs(siteBounds[at] - keptBounds[at]);
      if (!(moved <= keptGrow / 4)) return false;
    }
    return true;
  }

  function plan(view: DetailView): DetailPlan {
    const cameraKey = cameraOf(view);
    const held = cameraKey !== null && timed("holds", () => holds(cameraKey));
    if (profile && profile.planChecks.length < 20_000) profile.planChecks.push(held);
    if (!held) {
      // Grown for motion only while the atoms move: at rest a plan culls exactly, and is kept while nothing moves.
      ctx.measure();
      const moving = plannedFor !== "" && ctx.combined !== plannedFor;
      plannedFor = ctx.combined;
      return planNow(view, moving ? MOTION : 0);
    }
    if (!CHECK_PLAN) return keptMade;
    // Checked: the plan made again exactly, with no margin for motion, and drawn; every brick it finds on show
    // (whether or not it then draws every row, as a cost decision) must be one the kept plan drew. The kept plan
    // stays the one later frames are held against.
    const kept = { levels: keptLevels.slice(), bounds: keptBounds.slice(), full: keptFull, made: keptMade, key: keptFor, grow: keptGrow };
    const made = planNow(view, 0);
    if (!kept.full) for (let brick = 0; brick < kept.levels.length; brick += 1) if (levels[brick] && !kept.levels[brick]) recordPlanMiss();
    keptLevels.set(kept.levels);
    keptBounds.set(kept.bounds);
    keptFull = kept.full;
    keptMade = kept.made;
    keptFor = kept.key;
    keptGrow = kept.grow;
    keptBuried = false;
    return made;
  }

  /** What the frame is planned for apart from the positions, or null for a scene drawn whole. */
  function cameraOf({ camera, height }: DetailView): string | null {
    ctx.space.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    modelView.multiplyMatrices(camera.matrixWorldInverse, ctx.space.matrixWorld);
    clip.multiplyMatrices(camera.projectionMatrix, modelView);
    let shown = "";
    for (const set of ctx.sets) {
      let drawn = 0;
      for (const mesh of set.meshes) if (mesh.visible && (mesh.material as ShaderMaterial).visible) drawn += 1;
      shown += `${drawn}:${set.group.opacity}`;
    }
    cameraStyle = `${height}|${ctx.widened}|${shown}`;
    return lastKey === "full" ? null : `${clip.elements.join(",")}|${cameraStyle}`;
  }

  /** Plan this frame, every brick's frustum test grown by `grow` angstroms (`MOTION` but for a check). */
  function planNow({ camera, height, budget, floor = FLOOR, price }: DetailView, grow: number): DetailPlan {
    return planSteps({ camera, height, budget, floor, price }, grow).next(0).value as DetailPlan;
  }

  async function prepare(view: DetailView, signal: AbortSignal): Promise<void> {
    const steps = planSteps(view, 0, true);
    let paused = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        if (steps.next(paused).done) return;
        const began = performance.now();
        await yieldPage(signal);
        paused = performance.now() - began;
      }
    } finally { steps.return({ full: true, cost: 0, whole: 0 }); }
  }

  function* planSteps({ camera, height, budget, floor = FLOOR, price }: DetailView, grow: number, sliced = false): Generator<void, DetailPlan, number> {
    let paused = 0;
    let sliceAt = sliced ? performance.now() : 0;
    ctx.seal();
    growing = grow;
    keptFor = "";
    keptBuried = true;
    let whole = 0;
    let shown = "";
    for (const set of ctx.sets) {
      let drawn = 0;
      for (const mesh of set.meshes) if (mesh.visible && (mesh.material as ShaderMaterial).visible) drawn += 1;
      set.drawn = drawn;
      shown += `${drawn}:${set.group.opacity}`;
      whole += set.count * drawn;
    }
    // A scene under the floor is drawn whole whatever share of the page it was
    // given and whatever a hand is doing; that is the promise the floor makes.
    if (whole <= budget || whole <= floor) {
      if (!lastPlan.full || lastKey !== "full") full();
      lastKey = "full";
      lastPlan = { full: true, cost: whole, whole };
      ctx.handle.onPlan?.(null);
      return lastPlan;
    }

    ctx.measure();
    ctx.space.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    modelView.multiplyMatrices(camera.matrixWorldInverse, ctx.space.matrixWorld);
    clip.multiplyMatrices(camera.projectionMatrix, modelView);
    const key = `${clip.elements.join(",")}|${height}|${ctx.widened}:${ctx.buries}|${ctx.combined}|${shown}`;
    if (key === lastKey) return lastPlan;
    lastKey = key;
    frustum.setFromProjectionMatrix(clip);
    const placing = performance.now();

    const count = ctx.brickSite.length;
    if (levels.length !== count) {
      levels = new Uint8Array(count);
      near = new Float64Array(count);
      order = new Uint32Array(count);
      screen = new Float64Array(count * 4);
    }
    const mv = modelView.elements;
    const pm = camera.projectionMatrix.elements;
    const c = clip.elements;
    const ortho = pm[15] > 0.5;
    const half = height / 2;
    const width = height * (pm[5] / pm[0]);
    /** Device pixels an angstrom spans at view depth `depth`. */
    const perUnit = (depth: number): number => (ortho ? half * pm[5] : (half * pm[5]) / Math.max(depth, 1e-3));
    /** Where a point stands on the screen, in device pixels, into `screenAt`. */
    const project = (x: number, y: number, z: number): void => {
      const w = c[3] * x + c[7] * y + c[11] * z + c[15];
      screenAt[0] = (((c[0] * x + c[4] * y + c[8] * z + c[12]) / w) * 0.5 + 0.5) * width;
      screenAt[1] = (((c[1] * x + c[5] * y + c[9] * z + c[13]) / w) * 0.5 + 0.5) * height;
    };
    // Taken once a pass: each `ctx` field is a getter, slow to read for every brick.
    const { siteBounds, brickSite, brickOffset, offsets, brickReach, widened, sets } = ctx;
    const within = sphereWithin(frustum);
    let visible = 0;
    let shownQuads = 0;
    let shownAtoms = 0;
    for (let brick = 0; brick < count; brick += 1) {
      if (sliced && (brick & 127) === 0 && performance.now() - sliceAt >= 4) { paused += yield; sliceAt = performance.now(); }
      levels[brick] = LEVEL.NONE;
      const at = brickSite[brick] * 6;
      if (!(siteBounds[at] <= siteBounds[at + 3])) continue;
      const offset = offsets[brickOffset[brick]];
      const x = (siteBounds[at] + siteBounds[at + 3]) / 2 + offset[0];
      const y = (siteBounds[at + 1] + siteBounds[at + 4]) / 2 + offset[1];
      const z = (siteBounds[at + 2] + siteBounds[at + 5]) / 2 + offset[2];
      const ex = siteBounds[at + 3] - siteBounds[at];
      const ey = siteBounds[at + 4] - siteBounds[at + 1];
      const ez = siteBounds[at + 5] - siteBounds[at + 2];
      const radius = Math.sqrt(ex * ex + ey * ey + ez * ez) / 2 + brickReach[brick] * widened + grow;
      if (!within(x, y, z, radius)) continue;
      // The nearest box corner in view depth. Keep the same arithmetic as
      // the eight-corner walk; screen rectangles are needed only for burial.
      const reach = brickReach[brick] * widened;
      const cx = (mv[2] > 0 ? siteBounds[at + 3] + reach : siteBounds[at] - reach) + offset[0];
      const cy = (mv[6] > 0 ? siteBounds[at + 4] + reach : siteBounds[at + 1] - reach) + offset[1];
      const cz = (mv[10] > 0 ? siteBounds[at + 5] + reach : siteBounds[at + 2] - reach) + offset[2];
      near[brick] = -(mv[2] * cx + mv[6] * cy + mv[10] * cz + mv[14]);
      order[visible] = brick;
      visible += 1;
      for (const set of sets) {
        shownQuads += set.perBrick[brick] * set.drawn;
        if (set.kind === "atoms" && set.drawn && set.group.hides && set.group.opacity >= 1) shownAtoms += set.perBrick[brick];
      }
    }
    let nearest = Infinity;
    let furthest = -Infinity;
    for (let at = 0; at < visible; at += 1) {
      const depth = near[order[at]];
      if (depth < nearest) nearest = depth;
      if (depth > furthest) furthest = depth;
    }
    recordWork("frustumBricks", count);
    const scale = perUnit(nearest);
    const counting = ctx.buries && (price === undefined || worth.counts(shownAtoms, scale, shownQuads * price));
    let front: Uint32Array = order.subarray(0, visible);
    recordWork("projectedCorners", counting ? visible * 8 : 0);
    recordWork("sortedBricks", counting ? visible : 0);
    if (counting) {
      // Only a burial proof consumes projected rectangles and depth order.
      for (const brick of front) {
        if (sliced && (brick & 127) === 0 && performance.now() - sliceAt >= 4) { paused += yield; sliceAt = performance.now(); }
        const at = ctx.brickSite[brick] * 6;
        const offset = ctx.offsets[ctx.brickOffset[brick]];
        const reach = ctx.brickReach[brick] * ctx.widened;
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let corner = 0; corner < 8; corner += 1) {
          const cx = (corner & 1 ? ctx.siteBounds[at + 3] + reach : ctx.siteBounds[at] - reach) + offset[0];
          const cy = (corner & 2 ? ctx.siteBounds[at + 4] + reach : ctx.siteBounds[at + 1] - reach) + offset[1];
          const cz = (corner & 4 ? ctx.siteBounds[at + 5] + reach : ctx.siteBounds[at + 2] - reach) + offset[2];
          project(cx, cy, cz);
          x0 = Math.min(x0, screenAt[0]); y0 = Math.min(y0, screenAt[1]);
          x1 = Math.max(x1, screenAt[0]); y1 = Math.max(y1, screenAt[1]);
        }
        screen[brick * 4] = x0; screen[brick * 4 + 1] = y0;
        screen[brick * 4 + 2] = x1; screen[brick * 4 + 3] = y1;
      }
      const slab = (BUCKETS - 1) / Math.max(furthest - nearest, 1e-6);
      front = byBucket(order, visible, (brick) => Math.floor((near[brick] - nearest) * slab));
      burial.reset(width, height);
    }
    addPhase("bricks", performance.now() - placing);
    // The atoms' columns, made at the first count, before its clock starts.
    if (counting) for (const set of ctx.sets) void set.site;
    const began = performance.now(), pausedBeforeBurial = paused;
    let drawnCount = 0;
    let spent = 0;
    if (!counting) {
      for (const brick of front) levels[brick] = LEVEL.FULL;
      drawnCount = visible;
      spent = shownQuads;
    } else for (const brick of front) {
      if (sliced && (brick & 31) === 0 && performance.now() - sliceAt >= 4) { paused += yield; sliceAt = performance.now(); }
      if (burial.buried(screen[brick * 4], screen[brick * 4 + 1], screen[brick * 4 + 2], screen[brick * 4 + 3], near[brick])) continue;
      levels[brick] = LEVEL.FULL;
      order[drawnCount++] = brick;
      const offset = ctx.offsets[ctx.brickOffset[brick]];
      for (const set of ctx.sets) {
        spent += set.perBrick[brick] * set.drawn;
        if (set.kind !== "atoms" || !set.drawn || !set.group.hides || set.group.opacity < 1) continue;
        const site = set.site!, radius = set.radius!, alpha = set.alpha!;
        for (let at = set.start[brick]; at < set.start[brick + 1]; at += 1) {
          if (sliced && (at & 4095) === 0 && performance.now() - sliceAt >= 4) { paused += yield; sliceAt = performance.now(); }
          if (alpha[at] < 1) continue;
          ctx.positions.siteAt(site[at], place);
          const x = place[0] + offset[0];
          const y = place[1] + offset[1];
          const z = place[2] + offset[2];
          const depth = -(mv[2] * x + mv[6] * y + mv[10] * z + mv[14]);
          const r = radius[at];
          // A clipped sphere's projected disc is not fully opaque. Frustum planes are in local scene units.
          if (frustum.planes[5].distanceToPoint(probe.center.set(x, y, z)) <= r) continue;
          const across = r * perUnit(depth);
          // An atom the size rule leaves undrawn hides nothing; a hundredth of
          // margin keeps this count from claiming one the shader leaves out.
          if (across < HIDDEN_PIXELS * 1.01) continue;
          project(x, y, z);
          burial.cover(screenAt[0], screenAt[1], across, depth + r);
        }
      }
    }
    if (counting && price !== undefined) worth.learn(shownAtoms, scale, performance.now() - began - paused + pausedBeforeBurial, (shownQuads - spent) * price);
    addPhase("bury", performance.now() - began);
    const drawnBricks = order.subarray(0, drawnCount);
    const rows = ctx.sets.reduce((sum, set) => sum + set.count, 0);
    if ((drawnCount === visible && visible === count) || (price !== undefined && (whole - spent) * price < rows * perRow)) {
      // Nothing was left out, or too little to pay for the lists: the picture is the one drawn at rest.
      full();
      lastPlan = { full: true, cost: whole, whole };
      recordPlan(counting, visible, count, drawnCount, true, 1);
      // Every row drawn: the picture is the one at rest, wherever the atoms go.
      keep(cameraOf({ camera, height, budget }));
      ctx.handle.onPlan?.(null);
      return lastPlan;
    }

    // The lists, every drawn row in the order the whole scene draws it, so
    // two surfaces at one depth settle the same way here as at rest and the
    // frame is the picture at rest wherever it draws.
    // Lists already on the card for these very bricks are not written again: while a run plays, a plan made
    // again for atoms that moved a little mostly draws the same bricks.
    // Made before the clock starts: what lists cost a row is learnt here, and making them the first time is no part of it.
    ctx.sets.forEach(listsOf);
    const listing = performance.now();
    if (!listedLevels || listedLevels.length !== levels.length || !listedLevels.every((level, brick) => level === levels[brick])) {
      for (const set of ctx.sets) {
        const listed = set.bits!.write(levels, listedLevels, set.list.data);
        recordWork("listedRows", listed);
        sendList(set.list, listed);
        for (const mesh of set.meshes) {
          const material = mesh.material as ShaderMaterial;
          material.uniforms.listed.value = 1;
          material.uniforms.rowList.value = set.list.texture;
          mesh.geometry.setDrawRange(0, listed * cornersOf(mesh));
        }
      }
      perRow = (performance.now() - listing) / Math.max(rows, 1);
      if (!listedLevels || listedLevels.length !== levels.length) listedLevels = new Uint8Array(levels.length);
      listedLevels.set(levels);
    }
    addPhase("lists", performance.now() - listing);
    lastPlan = { full: false, cost: spent, whole };
    recordPlan(counting, visible, count, drawnCount, false, whole ? spent / whole : 1);
    keep(drawnCount === visible ? cameraOf({ camera, height, budget }) : null);
    if (ctx.handle.onPlan) {
      siteLevels.fill(0);
      for (const brick of drawnBricks) siteLevels[ctx.brickSite[brick]] = LEVEL.FULL;
      ctx.handle.onPlan(siteLevels);
    }
    return lastPlan;
  }

  const siteLevels = new Uint8Array(ctx.siteBricks);

  /** Keep the plan just made for `cameraKey`, with its boxes; null where it left a brick out as buried. */
  function keep(cameraKey: string | null): void {
    keptBuried = cameraKey === null;
    keptFor = cameraKey ?? "";
    keptStyle = cameraStyle;
    if (keptBounds.length !== ctx.siteBounds.length) keptBounds = new Float32Array(ctx.siteBounds.length);
    keptBounds.set(ctx.siteBounds);
    if (keptLevels.length !== levels.length) keptLevels = new Uint8Array(levels.length);
    keptLevels.set(levels);
    keptReach = levels.every(Boolean) ? ctx.brickReach.reduce((least, reach) => Math.min(least, reach), Infinity) : null;
    keptFull = lastPlan.full;
    keptMade = lastPlan;
    keptGrow = growing;
  }
return {
    listedLevels: { enumerable: true, get: () => listedLevels, set: (value: DetailContext["listedLevels"]) => { listedLevels = value; } },
    full: { enumerable: true, get: () => full },
    frustum: { enumerable: true, get: () => frustum },
    modelView: { enumerable: true, get: () => modelView },
    clip: { enumerable: true, get: () => clip },
    probe: { enumerable: true, get: () => probe },
    burial: { enumerable: true, get: () => burial },
    worth: { enumerable: true, get: () => worth },
    perRow: { enumerable: true, get: () => perRow, set: (value: DetailContext["perRow"]) => { perRow = value; } },
    place: { enumerable: true, get: () => place },
    levels: { enumerable: true, get: () => levels, set: (value: DetailContext["levels"]) => { levels = value; } },
    near: { enumerable: true, get: () => near, set: (value: DetailContext["near"]) => { near = value; } },
    order: { enumerable: true, get: () => order, set: (value: DetailContext["order"]) => { order = value; } },
    screen: { enumerable: true, get: () => screen, set: (value: DetailContext["screen"]) => { screen = value; } },
    lastKey: { enumerable: true, get: () => lastKey, set: (value: DetailContext["lastKey"]) => { lastKey = value; } },
    lastPlan: { enumerable: true, get: () => lastPlan, set: (value: DetailContext["lastPlan"]) => { lastPlan = value; } },
    sorted: { enumerable: true, get: () => sorted, set: (value: DetailContext["sorted"]) => { sorted = value; } },
    tally: { enumerable: true, get: () => tally },
    byBucket: { enumerable: true, get: () => byBucket },
    keptFor: { enumerable: true, get: () => keptFor, set: (value: DetailContext["keptFor"]) => { keptFor = value; } },
    keptBounds: { enumerable: true, get: () => keptBounds, set: (value: DetailContext["keptBounds"]) => { keptBounds = value; } },
    keptBuried: { enumerable: true, get: () => keptBuried, set: (value: DetailContext["keptBuried"]) => { keptBuried = value; } },
    keptLevels: { enumerable: true, get: () => keptLevels, set: (value: DetailContext["keptLevels"]) => { keptLevels = value; } },
    keptFull: { enumerable: true, get: () => keptFull, set: (value: DetailContext["keptFull"]) => { keptFull = value; } },
    keptGrow: { enumerable: true, get: () => keptGrow, set: (value: DetailContext["keptGrow"]) => { keptGrow = value; } },
    plannedFor: { enumerable: true, get: () => plannedFor, set: (value: DetailContext["plannedFor"]) => { plannedFor = value; } },
    growing: { enumerable: true, get: () => growing, set: (value: DetailContext["growing"]) => { growing = value; } },
    keptMade: { enumerable: true, get: () => keptMade, set: (value: DetailContext["keptMade"]) => { keptMade = value; } },
    holds: { enumerable: true, get: () => holds },
    plan: { enumerable: true, get: () => plan },
    cameraOf: { enumerable: true, get: () => cameraOf },
    planNow: { enumerable: true, get: () => planNow },
    prepare: { enumerable: true, get: () => prepare },
    siteLevels: { enumerable: true, get: () => siteLevels },
    keep: { enumerable: true, get: () => keep }
};
}
