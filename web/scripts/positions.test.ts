import { describe, expect, it } from "vitest";
import { positionsFor } from "../src/viewer/gl/positions";

describe("solved animation poses", () => {
  it("update only the texture sampled at phase zero", () => {
    const positions = positionsFor(2);
    const from = positions.from as { version: number; image: { data: Float32Array } };
    const to = positions.to as { version: number; image: { data: Float32Array } };
    const fromVersion = from.version;
    const toVersion = to.version;

    positions.solve(Float32Array.from([1, 2, 3, 4, 5, 6]));

    expect(from.version).toBe(fromVersion + 1);
    expect(to.version).toBe(toVersion);
    expect([...from.image.data.slice(0, 8)]).toEqual([1, 2, 3, 1, 4, 5, 6, 1]);
    positions.dispose();
  });
});
