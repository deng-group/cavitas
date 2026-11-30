import { expect, it } from "vitest";
import { areaOf, climb, governorFor, ladderAtRest, shareOf } from "../src/viewer/gl/governor";
import { fitCost, freshFit, stableGain } from "../src/viewer/gl/governor-model";

/** A card whose frame costs `fixed + perArea * area` ms at the ladder's step. */
const costAt = (ladder: ReturnType<typeof ladderAtRest>, fixed: number, perArea: number) => fixed + perArea * areaOf(ladder.step);

it("steps down at once on a costly window and back up one step at a time, never on the first cheap window", () => {
  const ladder = ladderAtRest();
  climb(ladder, 40);
  expect(shareOf(ladder.step)).toBeLessThan(0.85);
  const low = ladder.step;
  climb(ladder, 3);
  expect(ladder.step).toBe(low);
  let windows = 1;
  while (ladder.step === low && windows < 8) { climb(ladder, 3); windows += 1; }
  expect(ladder.step).toBe(low - 1);
});

it("waits twice as long after a step up that was undone at once", () => {
  const ladder = ladderAtRest();
  climb(ladder, 25);
  const low = ladder.step;
  for (let n = 0; n < 20 && ladder.step === low; n += 1) climb(ladder, 3);
  expect(ladder.step).toBe(low - 1);
  climb(ladder, 40);
  expect(ladder.step).toBeGreaterThan(low - 1);
  expect(ladder.need).toBe(4);
});

it("settles where the whole frame's cost meets the budget on an affine card, without hunting", () => {
  const ladder = ladderAtRest();
  const steps: number[] = [];
  for (let n = 0; n < 60; n += 1) { climb(ladder, costAt(ladder, 6, 14)); steps.push(ladder.step); }
  const tail = steps.slice(-25);
  expect(new Set(tail).size).toBe(1);
  expect(costAt(ladder, 6, 14)).toBeLessThanOrEqual(14);
  expect(shareOf(ladder.step)).toBeGreaterThanOrEqual(0.6);
});

it("goes under the floor only after the law has asked for less for several windows, and comes back", () => {
  const ladder = ladderAtRest();
  const floor = (): number => { let at = 0; while (shareOf(at + 1) !== undefined && shareOf(at) > 0.35) at += 1; return at; };
  let first = -1;
  for (let n = 0; n < 30; n += 1) {
    climb(ladder, costAt(ladder, 11, 30));
    if (first < 0 && ladder.step > floor()) first = n;
  }
  expect(first).toBeGreaterThanOrEqual(4);
  expect(shareOf(ladder.step)).toBeLessThan(0.35);
  for (let n = 0; n < 40; n += 1) climb(ladder, costAt(ladder, 2, 10));
  expect(shareOf(ladder.step)).toBeGreaterThanOrEqual(0.35);
});

it("fits an affine cost from two areas and bounds the integral gain by the delay", () => {
  const fit = freshFit();
  for (let n = 0; n < 40; n += 1) { const area = n % 2 ? 0.25 : 0.5; fitCost(fit, area, 3 + 20 * area); }
  expect(Math.abs(fit.fixed - 3)).toBeLessThan(0.2);
  expect(Math.abs(fit.perArea - 20)).toBeLessThan(0.5);
  expect(stableGain(1)).toBeCloseTo(1, 6);
  expect(stableGain(2)).toBeCloseTo(0.618, 3);
  expect(stableGain(3)).toBeCloseTo(0.445, 3);
});

it("keeps the share across a pause and is whole after rest", () => {
  const governor = governorFor();
  let now = 0;
  const frame = (cost: number, gap = 30) => governor.moving((now += gap), cost);
  for (let n = 0; n < 6; n += 1) frame(30);
  const reduced = governor.scale;
  expect(reduced).toBeLessThan(1);
  expect(frame(30, 120)).toBe(reduced);
  governor.rest();
  expect(frame(30)).toBe(1);
});
