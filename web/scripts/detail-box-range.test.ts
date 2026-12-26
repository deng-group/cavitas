import { expect, it } from "vitest";
import { boxRangeFor } from "../src/viewer/gl/detail-box-range";
import type { DetailContext } from "../src/viewer/gl/detail-context";

/** A tiny deterministic generator. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; };
}

/** Bricks' boxes in four slots, bricks with periodic images and some empty, as `gl/detail-measure.ts` holds them. */
function contextOf(siteBricks: number, weights: number[]) {
  const random = generator(3);
  const slotBounds = Array.from({ length: 4 }, () => {
    const bounds = new Float32Array(siteBricks * 6);
    for (let brick = 0; brick < siteBricks; brick += 1) {
      const centre = [random() * 300, random() * 300, random() * 300];
      for (let axis = 0; axis < 3; axis += 1) { bounds[brick * 6 + axis] = centre[axis] - random() * 4; bounds[brick * 6 + 3 + axis] = centre[axis] + random() * 4; }
      if (brick % 97 === 0) bounds.fill(Infinity, brick * 6, brick * 6 + 3).fill(-Infinity, brick * 6 + 3, brick * 6 + 6);
    }
    return bounds;
  });
  const offsets: [number, number, number][] = [[0, 0, 0], [250, 0, 0], [0, -250, 0]];
  const brickSite: number[] = [], brickOffset: number[] = [], brickAtoms: number[] = [];
  for (let brick = 0; brick < siteBricks; brick += 1) {
    // A site brick with no sites (an empty box) holds no atom rows, in any image.
    const empty = brick % 97 === 0;
    brickSite.push(brick); brickOffset.push(0); brickAtoms.push(brick % 13 === 0 || empty ? 0 : 5);
    if (brick % 7 === 0 && !empty) { brickSite.push(brick); brickOffset.push(1 + (brick % 2)); brickAtoms.push(3); }
  }
  const ctx = { seal: () => undefined, brickSite, brickOffset, brickAtoms, offsets, sets: [], siteBricks, slotBounds,
    positions: { weights: Float64Array.from(weights) }, measured: [1, 1, 1, 1], measureSlot: () => undefined } as unknown as DetailContext;
  return ctx;
}

/** The range as every brick was combined and projected before (step one of the md60 plan): the oracle. */
function everyBrick(ctx: DetailContext, d: number[]): { front: number; back: number } | null {
  const combined = new Float32Array(ctx.siteBricks * 6);
  const weights = ctx.positions.weights;
  for (let slot = 0; slot < 4; slot += 1) {
    if (weights[slot] === 0) continue;
    for (let at = 0; at < combined.length; at += 6) for (let axis = at; axis < at + 3; axis += 1) {
      const a = weights[slot] * ctx.slotBounds[slot][axis], b = weights[slot] * ctx.slotBounds[slot][axis + 3];
      if (a < b) { combined[axis] += a; combined[axis + 3] += b; } else { combined[axis] += b; combined[axis + 3] += a; }
    }
  }
  let front = -Infinity, back = Infinity;
  const hx = d[0] > 0 ? 3 : 0, hy = d[1] > 0 ? 4 : 1, hz = d[2] > 0 ? 5 : 2;
  ctx.brickSite.forEach((site, brick) => {
    const at = site * 6;
    if (!(combined[at] <= combined[at + 3]) || !ctx.brickAtoms[brick]) return;
    const o = ctx.offsets[ctx.brickOffset[brick]];
    const shift = d[0] * o[0] + d[1] * o[1] + d[2] * o[2];
    front = Math.max(front, shift + d[0] * combined[at + hx] + d[1] * combined[at + hy] + d[2] * combined[at + hz]);
    back = Math.min(back, shift + d[0] * combined[at + 3 - hx] + d[1] * combined[at + 5 - hy] + d[2] * combined[at + 7 - hz]);
  });
  return front >= back ? { front, back } : null;
}

it("finds by brick groups the very range every brick gave, under a still frame, a tween and a curve", () => {
  for (const weights of [[0, 1, 0, 0], [0, 0.6, 0.4, 0], [-0.0625, 0.5625, 0.5625, -0.0625]]) {
    const ctx = contextOf(5000, weights);
    const boxRange = boxRangeFor(ctx);
    for (const d of [[0.3, -0.5, 0.7], [1, 0, 0], [-0.6, 0.6, -0.52], [0, 0, -1]]) {
      expect(boxRange(d[0], d[1], d[2])).toEqual(everyBrick(ctx, d));
    }
  }
});

it("finds the range of a repeat, whose every cell holds the same bricks, from one cell's boxes", () => {
  const ctx = contextOf(60, [-0.0625, 0.5625, 0.5625, -0.0625]);
  const cell = ctx.brickSite.map((site, at) => ({ site, atoms: ctx.brickAtoms[at] })).filter((_, at) => ctx.brickOffset[at] === 0);
  const offsets = Array.from({ length: 1000 }, (_, at): [number, number, number] => [at % 10 * 300.1, Math.floor(at / 10) % 10 * -299.7, Math.floor(at / 100) * 301.3]);
  const every = offsets.flatMap((_, offset) => cell.map((brick) => ({ ...brick, offset })));
  Object.assign(ctx, { offsets, brickSite: every.map(({ site }) => site), brickAtoms: every.map(({ atoms }) => atoms), brickOffset: every.map(({ offset }) => offset) });
  const boxRange = boxRangeFor(ctx);
  for (const d of [[0.3, -0.5, 0.7], [1, 0, 0], [-0.6, 0.6, -0.52], [0, 0, -1]]) expect(boxRange(d[0], d[1], d[2])).toEqual(everyBrick(ctx, d));
});

it("boxes a frame's groups once as it moves between slots, and finds the same range as every brick", () => {
  const weights = [-0.0625, 0.5625, 0.5625, -0.0625];
  const ctx = contextOf(3000, weights);
  // Each slot's frame carries its own brick boxes (`Positions.boxes`), the arrays the slots' bounds were copied from.
  const frames = ctx.slotBounds.map((bounds) => Float32Array.from(bounds));
  const extra = Float32Array.from(frames[0], (value, at) => value + (at % 6 < 3 ? -1 : 1) * 0.5 + 7);
  const boxes = [...frames];
  const measured = [1, 2, 3, 4];
  Object.assign(ctx, { measured, positions: { weights: Float64Array.from(weights), boxes } });
  const boxRange = boxRangeFor(ctx);
  const d = [0.3, -0.5, 0.7];
  expect(boxRange(d[0], d[1], d[2])).toEqual(everyBrick(ctx, d));
  // A data step: every frame moves one slot down and a new one arrives last, each slot written again.
  boxes.splice(0, 4, boxes[1], boxes[2], boxes[3], extra);
  boxes.forEach((frame, slot) => { (ctx.slotBounds[slot] as Float32Array).set(frame as Float32Array); measured[slot] += 4; });
  for (const dir of [d, [-0.6, 0.6, -0.52], [0, 0, -1]]) expect(boxRange(dir[0], dir[1], dir[2])).toEqual(everyBrick(ctx, dir));
});

it("makes a staged frame's group boxes ahead of its swap, whole or in part, and finds the same range", () => {
  const weights = [-0.0625, 0.5625, 0.5625, -0.0625];
  for (const presentsAhead of [0, 2, 6]) {
    const ctx = contextOf(3000, weights);
    const boxes = ctx.slotBounds.map((bounds) => Float32Array.from(bounds));
    const staged = Float32Array.from(boxes[0], (value, at) => value + (at % 6 < 3 ? -1 : 1) * 0.25 - 5);
    const measured = [1, 2, 3, 4];
    const positions = { weights: Float64Array.from(weights), boxes, stagedBoxes: staged };
    Object.assign(ctx, { measured, positions });
    const boxRange = boxRangeFor(ctx);
    const d = [0.3, -0.5, 0.7];
    for (let present = 0; present <= presentsAhead; present += 1) expect(boxRange(d[0], d[1], d[2] + present * 1e-3)).toEqual(everyBrick(ctx, [d[0], d[1], d[2] + present * 1e-3]));
    // The swap: the staged frame arrives last, every frame moving one slot down.
    boxes.splice(0, 4, boxes[1], boxes[2], boxes[3], staged);
    boxes.forEach((frame, slot) => { (ctx.slotBounds[slot] as Float32Array).set(frame as Float32Array); measured[slot] += 4; });
    for (const dir of [d, [-0.6, 0.6, -0.52], [0, 0, -1]]) expect(boxRange(dir[0], dir[1], dir[2])).toEqual(everyBrick(ctx, dir));
  }
});
