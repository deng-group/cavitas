import { expect, it } from "vitest";
import { blendWeights, slotKeyOf, stagedWaiting, swappedKeyOf } from "../src/viewer/gpu/cull-blocks";
import { takeStaged, type StagedMirror } from "../src/viewer/gpu/stage-upload";
import { bindCacheFor } from "../src/viewer/gpu/bind-cache";
import { BLOCK_ARGS, BLOCK_COMBINE, CULL_BLOCKS, QUARTER, QUARTERS } from "../src/viewer/gpu/shader-cull-blocks";
import { tweenPairOf } from "../src/viewer/gpu/positions-stage";
import type { Texture } from "three";

it("weighs a group's frames as its sites are blended", () => {
  const read = [true, true, true, true];
  expect(blendWeights(0, 0, [0, 0, 0, 0], [false, true, false, false])).toEqual([0, 1, 0, 0]);
  expect(blendWeights(0, 0.25, [0, 0, 0, 0], [false, true, true, false])).toEqual([0, 0.75, 0.25, 0]);
  expect(blendWeights(1, 0, [-0.0625, 0.5625, 0.5625, -0.0625], read)).toEqual([-0.0625, 0.5625, 0.5625, -0.0625]);
  expect(blendWeights(1, 0, [0.1, 0.9, 0, 0], [false, true, false, false])).toEqual([0, 0.9, 0, 0]);
  expect(blendWeights(0, 0, [0, 0, 0, 0], [false, false, false, false])).toBeNull();
});

it("makes a frame's block boxes again when its contents change, and each frame while it is being sent", () => {
  const texture = { id: 7, version: 3, userData: { written: 2 } } as unknown as Texture;
  expect(slotKeyOf(texture, false, 1)).toBe(slotKeyOf(texture, false, 2));
  expect(slotKeyOf(texture, true, 1)).not.toBe(slotKeyOf(texture, true, 2));
  const sent = slotKeyOf(texture, false, 1);
  (texture as unknown as { version: number }).version = 4;
  expect(slotKeyOf(texture, false, 1)).not.toBe(sent);
});

it("binds a layout of sparse bindings at the numbers given", () => {
  const made: GPUBindGroupDescriptor[] = [];
  const device = { createBindGroup: (descriptor: GPUBindGroupDescriptor) => (made.push(descriptor), {}) } as unknown as GPUDevice;
  const cache = bindCacheFor(device);
  const layout = {} as GPUBindGroupLayout;
  const buffers = [{ size: 16, usage: 128 }, { size: 32, usage: 128 }] as unknown as GPUBuffer[];
  cache.groupOf(layout, buffers, [3, 14]);
  expect([...made[0].entries].map((entry) => entry.binding)).toEqual([3, 14]);
  cache.groupOf(layout, buffers, [3, 14]);
  expect(made.length).toBe(1);
});

it("declares the block-first entry points within eight storage buffers a stage", () => {
  for (const entry of ["slotBoxes", "blocksTest", "rowsListed", "scatterListed"]) expect(CULL_BLOCKS).toContain(`fn ${entry}(`);
  expect(BLOCK_COMBINE).toContain("fn combineBoxes(");
  expect(BLOCK_ARGS).toContain("fn listArgs(");
  expect((BLOCK_COMBINE.match(/var<storage/g) ?? []).length).toBeLessThanOrEqual(8);
});

it("measures a curve against the tween of its two heaviest frames read", () => {
  const read = [true, true, true, true];
  expect(tweenPairOf([-0.0625, 0.5625, 0.5625, -0.0625], read)).toEqual({ near: 1, far: 2, share: 0.5 });
  const quarter = tweenPairOf([-0.0703125, 0.8671875, 0.2265625, -0.0234375], read);
  expect([quarter.near, quarter.far]).toEqual([1, 2]);
  expect(quarter.share).toBeCloseTo(0.2265625 / (0.8671875 + 0.2265625), 6);
  expect(tweenPairOf([0, 1, 0, 0], read)).toEqual({ near: 1, far: 1, share: 0 });
  expect(tweenPairOf([0.4, 0.6, 0, 0], [false, true, true, false])).toEqual({ near: 1, far: 1, share: 0 });
});

it("bounds every site of a curve by the tween's box widened by the largest deviation, inside the interval sum", () => {
  let state = 11;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const sites = 64;
  const frames = [0, 1, 2, 3].map((k) => Float64Array.from({ length: sites }, (_, s) => s * 0.3 + k * 0.2 + random() * 0.5));
  const boxOf = (k: number) => [Math.min(...frames[k]), Math.max(...frames[k])];
  for (const t of [0.1, 0.25, 0.5, 0.8]) {
    const w = [0.5 * (-(t ** 3) + 2 * t * t - t), 0.5 * (3 * t ** 3 - 5 * t * t + 2), 0.5 * (-3 * t ** 3 + 4 * t * t + t), 0.5 * (t ** 3 - t * t)];
    const { near, far, share } = tweenPairOf(w, [true, true, true, true]);
    const blended = Array.from({ length: sites }, (_, s) => w.reduce((sum, weight, k) => sum + weight * frames[k][s], 0));
    const deviation = Math.max(...blended.map((p, s) => Math.abs(p - ((1 - share) * frames[near][s] + share * frames[far][s]))));
    const interval = w.reduce(([lo, hi], weight, k) => [lo + Math.min(weight * boxOf(k)[0], weight * boxOf(k)[1]), hi + Math.max(weight * boxOf(k)[0], weight * boxOf(k)[1])], [0, 0]);
    const tween = [(1 - share) * boxOf(near)[0] + share * boxOf(far)[0] - deviation, (1 - share) * boxOf(near)[1] + share * boxOf(far)[1] + deviation];
    const box = [Math.max(interval[0], tween[0]), Math.min(interval[1], tween[1])];
    for (const p of blended) expect(p >= box[0] - 1e-9 && p <= box[1] + 1e-9).toBe(true);
    expect(tween[1] - tween[0]).toBeLessThanOrEqual(interval[1] - interval[0] + 1e-9);
  }
});

it("lists a block with the mask of its quarters, and binds the curve's deviation", () => {
  expect(CULL_BLOCKS).toContain("fn quartersShown(");
  expect(BLOCK_COMBINE).toContain("var<storage, read> deviation");
  expect(QUARTERS * QUARTER).toBe(256);
});

it("finds a staged frame waiting for its swap, and the key its boxes will be read under after it", () => {
  const slot = { id: 1, version: 2, userData: { written: 5 } } as unknown as Texture;
  const staged = { id: 9, version: 4, userData: { written: 7, stagedAs: 3 } } as unknown as Texture;
  const mirrored = new Map<Texture, StagedMirror>([[slot, { buffer: {} as GPUBuffer, version: 2, written: 5 }],
    [staged, { buffer: {} as GPUBuffer, version: 4, written: -1, staged: 3 }]]);
  expect(stagedWaiting(mirrored)).toBe(staged);
  const ahead = swappedKeyOf(staged);
  // The swap counts one write (`gl/packed-textures.ts` `changed`) and the drawer marks the mirror current.
  (staged.userData as { written: number }).written += 1;
  expect(slotKeyOf(staged, false, 1)).toBe(ahead);
  takeStaged({} as GPUDevice, staged, mirrored.get(staged)!, 8);
  expect(stagedWaiting(mirrored)).toBeNull();
  // A frame still being sent (no token on its mirror yet) or staged again under a new token is not waiting.
  mirrored.set(staged, { buffer: {} as GPUBuffer, version: 4, written: -1 });
  expect(stagedWaiting(mirrored)).toBeNull();
  mirrored.set(staged, { buffer: {} as GPUBuffer, version: 4, written: -1, staged: 2 });
  expect(stagedWaiting(mirrored)).toBeNull();
});
