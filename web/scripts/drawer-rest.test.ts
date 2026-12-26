/** What a view gives back after its last frame, and when (`viewer/gpu/drawer-rest.ts`). */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DrawerContext } from "../src/viewer/gpu/drawer-context";
import { restingFor } from "../src/viewer/gpu/drawer-rest";

let done: string[];
let resting: ReturnType<typeof restingFor>;
let cost: number | null;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  done = [];
  cost = 12;
  const say = (what: string) => () => { done.push(what); };
  const ctx = {
    error: null, last: { items: [{ kind: "atoms" }] }, U: { COPY_DST: 8 },
    mirrorsReady: () => true, blank: () => ({}),
    redraw() { done.push("drawn again"); resting.drawn(); },
    trimCanvas: (draw: () => void) => { done.push("canvas"); draw(); },
    dropTargets: say("targets"), restStage: say("stage"), regions: { rest: say("regions") }, effects: { rest: say("effects") }, restPositions: say("positions"),
    device: { createCommandEncoder: () => ({ clearBuffer: say("some work"), finish: () => ({}) }), queue: { submit: (work: unknown[]) => { done.push(`submitted ${work.length}`); } } },
  };
  resting = restingFor(ctx as unknown as DrawerContext, () => cost);
});
afterEach(() => vi.useRealTimers());

const AT_REST = ["targets", "stage", "regions", "effects", "positions", "some work", "submitted 1"];

it("draws once more soon after the last frame and never at rest, when the driver has given its memory back", () => {
  resting.drawn();
  vi.advanceTimersByTime(399);
  expect(done).toEqual([]);
  vi.advanceTimersByTime(2);
  expect(done).toEqual(["canvas", "drawn again"]);
  done = [];
  vi.advanceTimersByTime(2500);
  expect(done).toEqual([]);
  vi.advanceTimersByTime(200);
  expect(done).toEqual(AT_REST);
  done = [];
  vi.advanceTimersByTime(60_000);
  expect(done).toEqual([]);
});

it("waits for the end of a motion, however long, and begins again at the next", () => {
  for (let frame = 0; frame < 600; frame += 1) { resting.drawn(); vi.advanceTimersByTime(16); }
  expect(done).toEqual([]);
  vi.advanceTimersByTime(3100);
  expect(done).toEqual(["canvas", "drawn again", ...AT_REST]);
  done = [];
  resting.drawn();
  vi.advanceTimersByTime(3100);
  expect(done).toEqual(["canvas", "drawn again", ...AT_REST]);
});

it("never draws a slow frame again, and gives the rest back all the same", () => {
  cost = 80;
  resting.drawn();
  vi.advanceTimersByTime(3100);
  expect(done).toEqual(AT_REST);
});
