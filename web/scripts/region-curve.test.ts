import { describe, expect, it } from "vitest";
import { fieldOf, packedCurve, type RegionVolume } from "../src/viewer/gl/region-layer";
import { drawnLabels, fieldShape, FIELD_POINTS } from "../src/viewer/gl/region-fields";
import { surfaceBricks } from "../src/viewer/gpu/surface-bricks";

/** A 3 x 3 x 3 grid with region 1 at the given points (base64 of the u8 labels). */
const gridAt = (points: number[], shape = [3, 3, 3]) => {
  const labels = new Uint8Array(shape[0] * shape[1] * shape[2]);
  for (const point of points) labels[point] = 1;
  return { dtype: "u8", shape: [labels.length], chunks: [Buffer.from(labels).toString("base64")], grid: shape };
};
const volumeOf = (grids: ReturnType<typeof gridAt>[]): RegionVolume => ({
  matrix: [[3, 0, 0], [0, 3, 0], [0, 0, 3]],
  frames: grids.map((grid) => ({ grid: grid as never, colors: ["#336699"] })),
  cells: [{ offset: [0, 0, 0], opacity: 1 }],
});

describe("regions on the atoms' curve", () => {
  const frames = [gridAt([0]), gridAt([13]), gridAt([26]), gridAt([4])];
  const volume = volumeOf(frames);

  it("packs four frames' inside-ness into one texel's four channels, in the order given, each smoothed through time with a median guard, and zero where the frame and its neighbours in time draw no region", () => {
    const packed = packedCurve(volume, [0, 1, 2, 3])!;
    const inside = (frame: number, at: number) => fieldOf(frames[Math.max(0, Math.min(3, frame))] as never)[4 * at];
    const numbered = (frame: number, at: number) => fieldOf(frames[frame] as never)[4 * at + 1];
    let drawn = 0, left = 0;
    for (let channel = 0; channel < 4; channel += 1) {
      for (let at = 0; at < 27; at += 1) {
        const x = inside(channel - 1, at), y = inside(channel, at), z = inside(channel + 1, at);
        const guarded = (a: number, b: number, c: number) => (a + 2 * [a, b, c].sort((p, q) => p - q)[1] + c + 2) >> 2;
        const smoothed = channel === 0 ? guarded(y, y, inside(1, at)) : channel === 3 ? guarded(inside(2, at), y, y) : guarded(x, y, z);
        const shown = [channel - 1, channel, channel + 1].some((frame) => numbered(Math.max(0, Math.min(3, frame)), at) === 1);
        if (shown) drawn += 1; else left += 1;
        expect(packed[4 * at + channel]).toBe(shown ? smoothed : 0);
      }
    }
    expect(drawn).toBeGreaterThan(0);
    expect(left).toBeGreaterThan(0);
  });

  it("leaves a hidden region out of the packed step, and packs again for other colours", () => {
    const hidden: RegionVolume = { ...volume, frames: volume.frames.map((frame) => ({ ...frame!, colors: [null] })) };
    expect(packedCurve(hidden, [0, 1, 2, 3])!.every((value) => value === 0)).toBe(true);
    expect(packedCurve(volume, [0, 1, 2, 3])!.some((value) => value > 0)).toBe(true);
  });

  it("draws a frame at rest as the steps either side of it pass through it, so stopping changes nothing", () => {
    const rest = packedCurve(volume, [1, 1, 1, 1])!;
    const step = packedCurve(volume, [0, 1, 2, 3])!;
    const back = packedCurve(volume, [2, 1, 0, 0])!;
    for (let at = 0; at < 27; at += 1) {
      expect(rest[4 * at + 1]).toBe(step[4 * at + 1]);
      expect(rest[4 * at + 1]).toBe(back[4 * at + 1]);
    }
  });

  it("hands the reserved texture brick extrema assembled from each frame's own, equal to reading the packed bytes", () => {
    const shape = [17, 9, 11];
    const points = (seed: number) => Array.from({ length: 300 }, (_, at) => (at * 37 + seed * 101) % (17 * 9 * 11));
    const many = volumeOf([0, 1, 2, 3, 4].map((seed) => gridAt(points(seed), shape)));
    const [n0, n1, n2] = fieldShape(many.frames[0]!.grid);
    for (const four of [[0, 1, 2, 3], [1, 2, 3, 4], [2, 2, 2, 2]]) {
      const packed = packedCurve(many, four)!;
      expect(surfaceBricks(packed, [n2, n1, n0], true)).toEqual(surfaceBricks(Uint8Array.from(packed), [n2, n1, n0], true));
    }
  });

  it("is made once for the same four frames, and the frames read backwards are their own curve", () => {
    expect(packedCurve(volume, [0, 1, 2, 3])).toBe(packedCurve(volume, [0, 1, 2, 3]));
    const backwards = packedCurve(volume, [3, 2, 1, 0])!;
    expect(backwards[4 * 13 + 2]).toBe(packedCurve(volume, [0, 1, 2, 3])![4 * 13 + 1]);
  });

  it("gives up, so two frames are mixed instead, when a frame has no regions or the grids differ in shape", () => {
    expect(packedCurve({ ...volume, frames: [...volume.frames.slice(0, 3), null] }, [0, 1, 2, 3])).toBeNull();
    expect(packedCurve(volumeOf([...frames.slice(0, 3), gridAt([0], [3, 3, 4])]), [0, 1, 2, 3])).toBeNull();
  });
});

describe("a region on one frame of a step only", () => {
  const named = (points: number[], label: string | null) => ({ grid: gridAt(points) as never, colors: ["#336699"], labels: [label] });
  it("keeps its shape through every channel of the step, so it fades rather than shrinks", () => {
    const volume: RegionVolume = {
      matrix: [[3, 0, 0], [0, 3, 0], [0, 0, 3]],
      frames: [named([13], "A1"), named([13], "A1"), named([0], "B1"), named([0], "B1")],
      cells: [{ offset: [0, 0, 0], opacity: 1 }],
    };
    const packed = packedCurve(volume, [0, 1, 2, 3])!;
    const inside = Math.max(packed[4 * 13], packed[4 * 13 + 1], packed[4 * 13 + 2], packed[4 * 13 + 3]);
    expect(inside).toBeGreaterThan(100);
    for (let channel = 0; channel < 4; channel += 1) expect(packed[4 * 13 + channel]).toBe(packed[4 * 13 + 1]);
    for (let channel = 0; channel < 4; channel += 1) expect(packed[channel]).toBe(packed[2]);
  });
});

describe("approximations that keep the fill steady and bounded", () => {
  it("drops a region that is there on one frame only, and fills a hole there on one frame only", () => {
    const blip = volumeOf([gridAt([]), gridAt([]), gridAt([13]), gridAt([]), gridAt([])]);
    expect(packedCurve(blip, [1, 2, 3, 4])![4 * 13 + 1]).toBe(packedCurve(blip, [1, 2, 3, 4])![4 * 0 + 1]);
    const hole = volumeOf([gridAt([13]), gridAt([13]), gridAt([]), gridAt([13]), gridAt([13])]);
    const steady = fieldOf(gridAt([13]) as never)[4 * 13];
    expect(packedCurve(hole, [1, 2, 3, 4])![4 * 13 + 1]).toBe(steady);
  });

  it("draws a grid over the point budget coarsened, each coarse cell taking its fine cells' majority label", () => {
    const side = Math.ceil(Math.cbrt(FIELD_POINTS)) + 2;
    const labels = new Uint8Array(side ** 3);
    for (let i = 0; i < side; i += 1) for (let j = 0; j < side; j += 1) for (let k = 0; k < side; k += 1) {
      labels[(i * side + j) * side + k] = i < side / 2 ? 1 : 0;
    }
    const grid = { dtype: "u8", shape: [labels.length], values: labels, grid: [side, side, side] } as never;
    const shape = fieldShape(grid);
    expect(shape[0] * shape[1] * shape[2]).toBeLessThanOrEqual(FIELD_POINTS);
    const { labels: drawn } = drawnLabels(grid);
    expect(drawn[0]).toBe(1);
    expect(drawn[drawn.length - 1]).toBe(0);
    expect(fieldOf(grid).length).toBe(4 * shape[0] * shape[1] * shape[2]);
  });
});

describe("needles and fins on a region", () => {
  it("are cut away, while the region's body and a small region stay whole", () => {
    const n = 12;
    const labels = new Uint8Array(n ** 3);
    const at = (i: number, j: number, k: number) => (i * n + j) * n + k;
    for (let i = 2; i < 7; i += 1) for (let j = 2; j < 7; j += 1) for (let k = 2; k < 7; k += 1) labels[at(i, j, k)] = 1;
    for (let i = 7; i < 10; i += 1) labels[at(i, 4, 4)] = 1;
    labels[at(10, 10, 10)] = 2;
    const grid = { dtype: "u8", shape: [labels.length], values: labels, grid: [n, n, n] } as never;
    const { labels: drawn } = drawnLabels(grid);
    expect(drawn[at(8, 4, 4)]).toBe(0);
    expect(drawn[at(9, 4, 4)]).toBe(0);
    expect(drawn[at(4, 4, 4)]).toBe(1);
    expect(drawn[at(2, 4, 4)]).toBe(1);
    expect(drawn[at(10, 10, 10)]).toBe(2);
  });
});
