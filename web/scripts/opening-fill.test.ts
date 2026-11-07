import { expect, it } from "vitest";
import { createRuntime, disposeRuntime } from "../src/state/runtime";
import { holdOpeningFill, openingFillHeld, releaseOpeningFill, startOpeningFill } from "../src/state/opening-fill";

it("starts ordinary streams immediately", () => {
  const runtime = createRuntime({});
  let starts = 0;
  startOpeningFill(runtime, () => starts++);
  expect(starts).toBe(1);
  disposeRuntime(runtime);
});

it("holds an opening's requests until the complete reference picture is ready", async () => {
  const runtime = createRuntime({});
  holdOpeningFill(runtime);
  let starts = 0;
  startOpeningFill(runtime, () => starts++);
  await Promise.resolve();
  expect(starts).toBe(0);
  releaseOpeningFill(runtime);
  await Promise.resolve();
  expect(starts).toBe(1);
  expect(openingFillHeld(runtime)).toBe(false);
  disposeRuntime(runtime);
});

it("closing a tab discards the held requests instead of starting them later", async () => {
  const runtime = createRuntime({});
  holdOpeningFill(runtime);
  let starts = 0;
  startOpeningFill(runtime, () => starts++);
  disposeRuntime(runtime);
  releaseOpeningFill(runtime);
  await Promise.resolve();
  expect(starts).toBe(0);
  expect(openingFillHeld(runtime)).toBe(false);
});
