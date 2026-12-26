/**
 * Listed rows' records (`spec/rendering/md60.md`, "Listed rows' shapes"; `gpu/listed-shapes-wgsl.ts`): for each culled
 * engine group, a buffer of records its quads read at binding 3, one a listed row, made by a compute pass before the
 * seeds (last frame's kept list) and again after the culling test (this frame's fresh list). Records cover at most the
 * group's capacity of rows; a row past it is computed by its vertices, so any capacity draws the same picture. The
 * capacity follows the lists' lengths, read back without waiting every few frames, between a sixteenth of the rows'
 * capacity step and every row. `window.__CAVITAS_LISTED_SHAPES__ = false`, read once at boot, turns the records off.
 */
import { htmlBoot } from "../../state/html-boot";
import type { DrawerContext, Held, Item, Kept } from "./drawer-context";
import { ATOM_RECORD, LISTED_SHAPES, RECORD_LANES, STICK_RECORD } from "./listed-shapes-wgsl";
import { GROUP_SIZE } from "./shader-common";

const ON = htmlBoot("__CAVITAS_LISTED_SHAPES__") !== false;
/** Records are made for a whole number of these rows. */
const CAPACITY_STEP = 4096;
/** Frames between two readings of a group's list lengths. */
const READ_EVERY = 8;
/** Workgroups a record pass dispatches at most; each lane takes every so-many-th row (a grid-strided loop). */
const MOST_WORKGROUPS = 128;
/** A group's records not used for this long are given back. */
const IDLE_MS = 3000;

/** One group's records, the two uniforms naming its lists, and the reading of its lists' lengths. */
interface Records { kind: number; count: number; capacity: number; records: GPUBuffer; listings: [GPUBuffer, GPUBuffer]; readback: GPUBuffer;
  reading: boolean; frames: number; wanted: number; usedAt: number }

/** One culled group of a frame, as the encoder holds it. */
export interface Listed { item: Item; offset: number; held: Held; kept: Kept }

/** The capacity for `rows` listed rows of a group of `count` rows: whole steps, at least one, at most every row. */
export function capacityFor(rows: number, count: number): number {
  return Math.min(count, Math.max(CAPACITY_STEP, Math.ceil(rows / CAPACITY_STEP) * CAPACITY_STEP));
}

/** The capacity a reading of `kept` rows asks for, or the one held where it still serves (at most twice the need). */
export function capacityAfter(kept: number, held: number, count: number): number {
  const wanted = capacityFor(Math.ceil(kept * 1.25), count);
  return wanted > held || wanted * 2 < held ? wanted : held;
}

export interface ListedShapes {
  /** Whether `item`'s culled draws read records: an engine group of atoms or bonds drawn by the plain shaders. */
  qualifies(item: Item): boolean;
  /** The records `held`'s draws bind at binding 3, or null where it has none. */
  bufferOf(held: Held): GPUBuffer | null;
  /** One compute pass recording each group's list: its kept rows of last frame (`kept`) or this frame's fresh rows. */
  encode(encoder: GPUCommandEncoder, groups: readonly Listed[], which: "kept" | "fresh", stamps?: GPUComputePassTimestampWrites): void;
  /** Bytes the records hold on the card. */
  held(): number;
}

/** The listed records of the drawer `ctx`, its pipeline compiled. */
export async function listedShapesFor(ctx: DrawerContext): Promise<ListedShapes> {
  const { C, uniform, grouped, read, write } = ctx;
  const layout = ctx.layoutOf([[C, uniform], [C, grouped], [C, read], [C, read], [C, read], [C, read], [C, read], [C, read], [C, read], [C, write], [C, uniform]]);
  const pipeline = ctx.compute(layout, await ctx.moduleOf(LISTED_SHAPES), "record");
  const byKept = new Map<Kept, Records>();

  /** `state`'s records and uniforms made for its capacity (again after a reading asked for another). */
  const sized = (state: Records): void => {
    state.records?.destroy();
    state.records = ctx.blank(16 * (1 + state.capacity * (state.kind === 0 ? ATOM_RECORD : STICK_RECORD)), ctx.U.STORAGE);
    state.listings.forEach((listing, at) => ctx.device.queue.writeBuffer(listing, 0, new Uint32Array([state.kind, at + 1, state.capacity, 0])));
  };
  /** The records of `group`, made at a first capacity of an eighth of its rows. */
  const stateOf = ({ item, kept }: Listed): Records => {
    let state = byKept.get(kept);
    if (state) return state;
    const listing = () => ctx.blank(16, ctx.U.UNIFORM | ctx.U.COPY_DST);
    state = { kind: item.kind === "bonds" ? 1 : 0, count: item.count, capacity: capacityFor(Math.ceil(item.count / 8), item.count),
      records: null as unknown as GPUBuffer, listings: [listing(), listing()], readback: ctx.blank(16, ctx.U.MAP_READ | ctx.U.COPY_DST),
      reading: false, frames: 0, wanted: 0, usedAt: 0 };
    sized(state);
    byKept.set(kept, state);
    return state;
  };
  /** Every few frames, `kept`'s list lengths read back without waiting, and the capacity they ask for kept for the next frame. */
  const watch = (state: Records, kept: Kept): void => {
    if (state.reading || (state.frames += 1) % READ_EVERY) return;
    state.reading = true;
    const encoder = ctx.device.createCommandEncoder();
    encoder.copyBufferToBuffer(kept.counts, 0, state.readback, 0, 16);
    ctx.device.queue.submit([encoder.finish()]);
    state.readback.mapAsync(GPUMapMode.READ).then(() => {
      const counts = new Uint32Array(state.readback.getMappedRange().slice(0));
      state.readback.unmap();
      state.wanted = capacityAfter(Math.max(counts[1], counts[2]), state.capacity, state.count);
      state.reading = false;
    }, () => undefined);
  };
  /** Records not drawn for `IDLE_MS` given back. */
  const sweep = (now: number): void => {
    for (const [kept, state] of byKept) {
      if (now - state.usedAt < IDLE_MS) continue;
      for (const buffer of [state.records, ...state.listings]) buffer.destroy();
      if (!state.reading) state.readback.destroy();
      byKept.delete(kept);
    }
  };

  return {
    qualifies: (item) => ON && (item.kind === "atoms" || item.kind === "bonds") && Boolean(item.culled) && !item.layered && ctx.isEngine(item) && !ctx.fullFor(item) && !ctx.looks.valued(item),
    bufferOf: (held) => (held.kept ? byKept.get(held.kept)?.records ?? null : null),
    encode(encoder, groups, which, stamps) {
      if (!groups.length) return;
      const now = performance.now();
      const pass = encoder.beginComputePass({ timestampWrites: stamps });
      pass.setPipeline(pipeline);
      for (const group of groups) {
        const state = stateOf(group);
        if (which === "kept" && state.wanted && state.wanted !== state.capacity) { state.capacity = state.wanted; sized(state); }
        state.usedAt = now;
        const { item, offset, kept } = group;
        const listAt = (which === "kept" ? kept.side : 2) * kept.stride * 4;
        pass.setBindGroup(0, ctx.bindCache.groupOf(layout, [ctx.frameBuffer, { buffer: ctx.groupBuffer, size: GROUP_SIZE }, ctx.rowsOf(item), ...ctx.positionsOf(item),
          { buffer: kept.list, offset: listAt, size: kept.stride * 4 }, kept.counts, state.records, state.listings[which === "kept" ? 0 : 1]]), [offset]);
        pass.dispatchWorkgroups(Math.min(MOST_WORKGROUPS, Math.ceil(state.capacity / RECORD_LANES)));
        if (which === "fresh") watch(state, kept);
      }
      pass.end();
      if (which === "fresh") sweep(now);
    },
    held: () => [...byKept.values()].reduce((sum, state) => sum + state.records.size, 0),
  };
}
