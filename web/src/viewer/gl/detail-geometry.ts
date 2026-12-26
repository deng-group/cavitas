

import { listOf, type Pulled } from "./instances";
import { rowBitsFor } from "./row-bits";
import { once } from "../../lib/once";

import { BRICK, RowColumns, RowSet, DetailContext } from "./detail-context";
/**
 * Give `set` its list of drawn rows and its row bits, made the first time a plan writes a list (`gl/detail-plan.ts`):
 * only WebGL draws from them, and a scene WebGPU draws never makes them (a list a row and a bit index, about 4 bytes a
 * row; `spec/rendering/md60.md`, 2026-11-29).
 */
export function listsOf(set: RowSet): void {
  if (set.bits) return;
  set.list.texture.dispose();
  set.list = listOf(set.count);
  set.bits = rowBitsFor(set.brickOf, set.start);
}

export function detailGeometry(ctx: DetailContext) {

  const sites = ctx.reference.length / 3;

  let siteBrickOf: DetailContext["siteBrickOf"] = ctx.prepared?.siteBrickOf ?? new Int32Array(sites);

  let siteBricks = 0;

  if (ctx.prepared) {
    siteBricks = ctx.prepared.siteBricks;
  } else if (ctx.tiles && ctx.tiles.length === sites) {
    // A fetched sequence's own tiles, so a brick the plan draws in detail
    // names the pieces of the stream that make it exact.
    siteBrickOf.set(ctx.tiles);
    for (const tile of ctx.tiles) if (tile + 1 > siteBricks) siteBricks = tile + 1;
  } else {
    const siteBrickKey = new Map<number, number>();
    for (let site = 0; site < sites; site += 1) {
      const x = ctx.reference[3 * site];
      const y = ctx.reference[3 * site + 1];
      const z = ctx.reference[3 * site + 2];
      const key =
        (Math.floor(x / BRICK) + 512) * 1_048_576 + (Math.floor(y / BRICK) + 512) * 1024 + (Math.floor(z / BRICK) + 512);
      let id = siteBrickKey.get(key);
      if (id === undefined) {
        id = siteBrickKey.size;
        siteBrickKey.set(key, id);
      }
      siteBrickOf[site] = id;
    }
    siteBricks = siteBrickKey.size;
  }
  if (siteBricks <= 0x10000 && siteBrickOf instanceof Int32Array) siteBrickOf = Uint16Array.from(siteBrickOf);

  /** Each site brick's box in each of the four position textures: min xyz, max xyz. */
  const slotBounds: Float32Array<ArrayBuffer>[] = [];
  // A scene at rest measures one of the four; each is made when it is first read.
  for (let slot = 0; slot < 4; slot += 1) Object.defineProperty(slotBounds, slot, { configurable: true, enumerable: true,
    get() {
      const value = new Float32Array(siteBricks * 6);
      Object.defineProperty(slotBounds, slot, { value, configurable: true, enumerable: true, writable: true });
      return value;
    } });

  const measured = [-1, -1, -1, -1];

  /** Each site brick's box under the weights about to be drawn. */
  let siteBounds = new Float32Array(siteBricks * 6);

  let combined = "";

  // The bricks proper: a site brick under one lattice offset.
  const offsets: [number, number, number][] = ctx.prepared?.offsets.slice() ?? [];

  const offsetIds = new Map<readonly number[], number>();

  const offsetKeys = new Map<string, number>();

  const offsetOf = (offset: readonly number[]): number => {
    let id = offsetIds.get(offset);
    if (id !== undefined) return id;
    const key = `${offset[0]},${offset[1]},${offset[2]}`;
    id = offsetKeys.get(key);
    if (id === undefined) {
      id = offsets.length;
      offsets.push([offset[0], offset[1], offset[2]]);
      offsetKeys.set(key, id);
    }
    offsetIds.set(offset, id);
    return id;
  };

  const brickKey = new Map<number, number>();

  const brickSite: number[] = ctx.prepared?.brickSite.slice() ?? [];

  const brickOffset: number[] = ctx.prepared?.brickOffset.slice() ?? [];

  const brickAtoms: number[] = ctx.prepared?.brickAtoms.slice() ?? [];

  const brickReach: number[] = ctx.prepared?.brickReach.slice() ?? [];

  const brickOf = (site: number, offset: readonly number[]): number => {
    const key = siteBrickOf[site] + siteBricks * offsetOf(offset);
    let id = brickKey.get(key);
    if (id === undefined) {
      id = brickSite.length;
      brickKey.set(key, id);
      brickSite.push(siteBrickOf[site]);
      brickOffset.push(offsetIds.get(offset)!);
      brickAtoms.push(0);
      brickReach.push(0);
    }
    return id;
  };

  const sets: RowSet[] = [];

  const meshes: Pulled[] = [];

  function setOf(kind: RowSet["kind"], count: number, columns: RowColumns, perBrick: ArrayLike<number>, drawnBy: readonly Pulled[], group: RowSet["group"]): RowSet {
    const brickOf = once(columns.brickOf), ordered = columns.ordered && once(columns.ordered);
    const set: RowSet = {
      kind,
      count,
      get brickOf() { return brickOf(); },
      get site() { return ordered?.().site; },
      get radius() { return ordered?.().radius; },
      get alpha() { return ordered?.().alpha; },
      perBrick: Uint32Array.from(perBrick),
      start: new Uint32Array(0),
      group,
      meshes: drawnBy,
      list: listOf(1),
      bits: null,
      drawn: 0,
    };
    sets.push(set);
    meshes.push(...drawnBy);
    return set;
  }

  let sealed = false;

  /** Freeze the bricks once every group is in: sizes and costs. */
  function seal(): void {
    if (sealed) return;
    sealed = true;
    const count = brickSite.length;
    for (const set of sets) {
      if (!ctx.prepared) {
        const rows = set.perBrick;
        set.perBrick = new Uint32Array(count);
        set.perBrick.set(rows);
        set.start = new Uint32Array(count + 1);
        for (let brick = 0; brick < count; brick += 1) set.start[brick + 1] = set.start[brick] + set.perBrick[brick];
      }
    }
  }
return {
    releaseGeometry: { value: () => {
      siteBrickOf = new Int32Array(0); siteBounds = new Float32Array(0);
      slotBounds.length = 0; offsets.length = 0;
      offsetIds.clear(); offsetKeys.clear(); brickKey.clear();
      brickSite.length = 0; brickOffset.length = 0; brickAtoms.length = 0; brickReach.length = 0;
      ctx.prepared = undefined;
    } },
    sites: { enumerable: true, get: () => sites },
    siteBrickOf: { enumerable: true, get: () => siteBrickOf },
    siteBricks: { enumerable: true, get: () => siteBricks, set: (value: DetailContext["siteBricks"]) => { siteBricks = value; } },
    slotBounds: { enumerable: true, get: () => slotBounds },
    measured: { enumerable: true, get: () => measured },
    siteBounds: { enumerable: true, get: () => siteBounds },
    combined: { enumerable: true, get: () => combined, set: (value: DetailContext["combined"]) => { combined = value; } },
    offsets: { enumerable: true, get: () => offsets },
    offsetIds: { enumerable: true, get: () => offsetIds },
    offsetKeys: { enumerable: true, get: () => offsetKeys },
    offsetOf: { enumerable: true, get: () => offsetOf },
    brickKey: { enumerable: true, get: () => brickKey },
    brickSite: { enumerable: true, get: () => brickSite },
    brickOffset: { enumerable: true, get: () => brickOffset },
    brickAtoms: { enumerable: true, get: () => brickAtoms },
    brickReach: { enumerable: true, get: () => brickReach },
    brickOf: { enumerable: true, get: () => brickOf },
    sets: { enumerable: true, get: () => sets },
    meshes: { enumerable: true, get: () => meshes },
    setOf: { enumerable: true, get: () => setOf },
    sealed: { enumerable: true, get: () => sealed, set: (value: DetailContext["sealed"]) => { sealed = value; } },
    seal: { enumerable: true, get: () => seal }
};
}
