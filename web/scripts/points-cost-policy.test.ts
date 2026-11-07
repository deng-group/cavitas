import { expect, it } from "vitest";
import { costPolicy, type CostTrial } from "../src/viewer/points/cost-policy";

it("bounds seven layout trials, excludes cold samples and tolerates reverse completion order", () => {
  const values = [1, 2, 4, 8, 16, 32, 64], costs = [20, 15, 10, 7, 8, 11, 16];
  const policy = costPolicy(values), trials: { trial: CostTrial<number>; ms: number }[] = [];
  for (let i = 0; i < 28; i++) {
    const trial = policy.choose("view", true).trial!;
    trials.push({ trial, ms: i < 7 ? 1000 : costs[values.indexOf(trial.value)] });
  }
  expect(policy.wantsTiming("view")).toBe(false);
  expect(policy.choose("view", true).trial).toBeUndefined();
  for (const { trial, ms } of trials.reverse()) expect(policy.record(trial, ms)).toBe(true);
  const choice = policy.choose("view", false);
  expect(choice.ready).toBe(true); expect(choice.value).toBe(8);
  expect(choice.costs?.get(8)).toEqual({ low: 7, median: 7, high: 7 });
  expect(policy.record(trials[0].trial, 1)).toBe(false);
});

it("retains the unbatched layout when a faster median has an overlapping repeated range", () => {
  const policy = costPolicy([1, 16]);
  const observed = [1000, 1000, 7, 6, 7.1, 8, 9, 6.5];
  for (const ms of observed) policy.record(policy.choose("cut", true).trial!, ms);
  expect(policy.choose("cut", false)).toMatchObject({ value: 1, ready: true });
});
