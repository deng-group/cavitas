import { expect, it } from "vitest";
import { culledBytes } from "../src/viewer/gpu/hull-cull";
import { HULL_ARGS, HULL_WORDS } from "../src/viewer/gpu/shader-hull-cull";

it("sizes a culled list for the arguments, a count and the verdict words a block, and every triangle's indices", () => {
  expect(culledBytes(1)).toBe(4 * (HULL_ARGS + 1 + HULL_WORDS + 3));
  expect(culledBytes(256)).toBe(4 * (HULL_ARGS + 1 + HULL_WORDS + 768));
  expect(culledBytes(257)).toBe(4 * (HULL_ARGS + 2 * (1 + HULL_WORDS) + 771));
});
