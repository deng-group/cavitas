import { describe, expect, it } from "vitest";
import { rowBitsFor } from "../src/viewer/gl/row-bits";

/** Rows scattered over bricks as M2's sites are, and a run of plans each changing a few bricks or most of them. */
describe("the rows a plan draws, kept as bits", () => {
  const bricks = 97;
  const count = 5_003;
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const brickOf = Uint32Array.from({ length: count }, () => Math.floor(random() * bricks));
  const start = new Uint32Array(bricks + 1);
  for (const brick of brickOf) start[brick + 1] += 1;
  for (let brick = 0; brick < bricks; brick += 1) start[brick + 1] += start[brick];

  const walked = (levels: Uint8Array): number[] => [...brickOf.keys()].filter((row) => levels[brickOf[row]] === 1);

  it("lists exactly the rows of the drawn bricks, ascending, whether it flips a few bricks or walks them all", () => {
    const bits = rowBitsFor(brickOf, start);
    const list = new Float32Array(count);
    let listed: Uint8Array | null = null;
    let levels = Uint8Array.from({ length: bricks }, () => (random() < 0.05 ? 1 : 0));
    for (let plan = 0; plan < 40; plan += 1) {
      const written = bits.write(levels, listed, list);
      expect(Array.from(list.subarray(0, written))).toEqual(walked(levels));
      listed = levels;
      const share = plan % 10 === 9 ? 0.6 : 0.03;
      levels = Uint8Array.from(listed, (level) => (random() < share ? 1 - level : level));
    }
  });

  it("starts again from the levels when there is nothing listed to change from", () => {
    const bits = rowBitsFor(brickOf, start);
    const list = new Float32Array(count);
    const some = Uint8Array.from({ length: bricks }, (_, brick) => brick % 3 === 0 ? 1 : 0);
    bits.write(some, null, list);
    const none = new Uint8Array(bricks);
    expect(bits.write(none, null, list)).toBe(0);
    const all = new Uint8Array(bricks).fill(1);
    expect(bits.write(all, none, list)).toBe(count);
  });
});
