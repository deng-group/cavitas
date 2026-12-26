/** A playing run waits for its layers' frames (`spec/engine/layers.md`, `spec/rendering/trajectories.md`). */
import { afterEach, describe, expect, it } from "vitest";
import { spheres } from "../src/engine/layers/shapes";
import { layersFor } from "../src/state/layers";
import { usePlayback } from "../src/state/playback";
import { createRuntime, disposeRuntime, type Runtime } from "../src/state/runtime";
import type { SceneDocument } from "../src/types";

const COUNT = 12;
const scene = {
  version: 10, title: "", lattice: { matrix: [[10, 0, 0], [0, 10, 0], [0, 0, 10]], inverse: [[0.1, 0, 0], [0, 0.1, 0], [0, 0, 0.1]], lengths: [10, 10, 10], angles: [90, 90, 90], volume: 1000 },
  sites: [{ symbol: "C", cartesian: [1, 1, 1], fractional: [0.1, 0.1, 0.1] }], guestIndices: [], bonds: [], crossBonds: [], copies: [], cavities: [], guests: [], repeat: {}, style: {},
  frames: { count: COUNT, sites: 1, fps: 60, mode: "loop", labels: [], positions: Float32Array.from({ length: 3 * COUNT }, () => 1) },
} as unknown as SceneDocument;
const opened: Runtime[] = [];
afterEach(() => { for (const runtime of opened.splice(0)) disposeRuntime(runtime); });
const played = async (values: Parameters<typeof spheres>[0]) => {
  const runtime = createRuntime({ __CAVITAS_SCENE__: scene });
  opened.push(runtime);
  await layersFor(runtime).set("held", spheres(values));
  const play = () => usePlayback.of(runtime).getState();
  play().setPlaying(true);
  return play;
};

describe("a run played with a layer", () => {
  it("goes where the clock says while the layer's frames are in hand", async () => {
    const play = await played({ frames: new Float32Array(3 * COUNT) });
    expect(play().waits()).toBe(false);
    expect([play().advance(7), play().index]).toEqual([7, 7]);
  });
  it("stands on the last frame the layer has until the next has come, and says so once it has lasted", async () => {
    const open: ((values: Float32Array) => void)[] = [];
    const play = await played((frame) => frame < 2 ? Promise.resolve(new Float32Array(3)) : new Promise((resolve) => { open[frame] = resolve; }));
    expect(play().waits()).toBe(true);
    await new Promise((done) => setTimeout(done, 0));
    expect([play().advance(5), play().index]).toEqual([1, 1]);
    expect(play().waits()).toBe(true);
    expect([play().buffering, play().fromStore]).toEqual([true, true]);
    await new Promise((done) => setTimeout(done, 320));
    play().waits();
    expect([play().buffering, play().fromStore]).toEqual([true, false]);
    for (let turn = 0; turn < COUNT; turn += 1) {
      open.forEach((give) => give(new Float32Array(3)));
      await new Promise((done) => setTimeout(done, 0));
      play().waits();
    }
    expect(play().waits()).toBe(false);
    expect(play().advance(1)).toBe(1);
  });
});
