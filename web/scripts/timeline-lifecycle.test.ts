import { expect, it } from "vitest";
import { mark, MARKS, whenComplete } from "../src/lib/timeline";

it("detaches a closed pane before the final startup mark, while live listeners still run once", () => {
  let closed = 0, live = 0;
  const stop = whenComplete(() => closed++);
  whenComplete(() => live++);
  stop();
  for (const name of MARKS) mark(name);
  expect(closed).toBe(0);
  expect(live).toBe(1);
  mark("panel");
  expect(live).toBe(1);
  expect(typeof whenComplete(() => {})).toBe("function");
});
