import { describe, expect, it } from "vitest";
import { columnTexels } from "../src/viewer/gl/packed-textures";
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

describe("a scene standing from its own column", () => {
  const column = Float64Array.from([1, 2, 3, 0.1, 5, 6, 7, 8, 9]);
  const image = (texture: unknown) => (texture as { image: { data: Float32Array; width: number; height: number } }).image;

  it("is read from the column, with no floats made for the texture", () => {
    const positions = positionsFor(3, undefined, undefined, { column });
    expect(positions.columnOf(1)).toBe(column);
    expect([...positions.siteAt(1, new Float64Array(3))]).toEqual([Math.fround(0.1), 5, 6]);
    expect(image(positions.from)).toMatchObject({ width: 3, height: 1 });
    expect(image(positions.from).data.length).toBe(4);
    const page = new Float32Array(8);
    columnTexels(column, 2, page);
    expect([...page]).toEqual([7, 8, 9, 1, 0, 0, 0, 0]);
    positions.dispose();
  });

  it("has the floats a frame written there has, once they are read", () => {
    const standing = positionsFor(3, undefined, undefined, { column }), written = positionsFor(3);
    written.solve(column);
    expect(standing.data[1]).toEqual(written.data[1]);
    expect(standing.columnOf(1)).toBeNull();
    standing.stand(column);
    expect(standing.written[1]).toBe(2);
    expect(image(standing.from).data.length).toBe(4);
    expect(standing.writable(1)).toEqual(written.data[1]);
    standing.dispose();
    written.dispose();
  });

  it("gives way to a frame, and hands back no buffer it never had", () => {
    const positions = positionsFor(3, undefined, undefined, { column });
    const frame = Float32Array.from({ length: 12 }, (_, at) => at);
    expect(positions.adopt(1, frame)).toBeNull();
    expect(positions.columnOf(1)).toBeNull();
    expect(positions.data[1]).toBe(frame);
    positions.dispose();
  });
});
