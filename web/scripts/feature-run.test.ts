import { afterEach, describe, expect, it, vi } from "vitest";
import { compute, provideCompute } from "../src/feature/compute";
import { onRunChanged, runOf, runSnapshot } from "../src/feature/run";
import type { ComputeRequest } from "../src/feature/types";
import { changingRun } from "../src/state/changing-run";
import { advanceFrames, frameIndex, setFrame } from "../src/state/frame-list";
import { disposeRuntime, type Runtime } from "../src/state/runtime";
import { useSelection } from "../src/state/selection";
import { useScene } from "../src/state/store";
import { frameReader, restfulness, type FrameReadSource } from "../src/state/stream-read";
import { packChunk, type Chunk } from "../src/state/stream-pieces";
import type { SceneDocument } from "../src/types";
import { framesOf, scene, viewer } from "./feature.fixture";

Object.assign(window, { innerWidth: 1200, innerHeight: 800 });
const made: Runtime[] = [];
const open = (document: SceneDocument, boot: Record<string, unknown> = {}) => {
  const runtime = viewer(document, boot);
  made.push(runtime);
  return runtime;
};
afterEach(() => { for (const runtime of made.splice(0)) disposeRuntime(runtime); provideCompute(null); });
const rounded = (values: ArrayLike<number>) => Array.from(values, (value) => Math.round(value * 1000) / 1000);

/** A run whose cell grows by 1 Å a frame, its atoms with it. */
const growing = (count: number, wait: () => Promise<void> = async () => {}) => {
  const asked: { frame: number; cellDamping?: number }[] = [];
  const frame = (index: number) => scene(10 + index, { properties: { count: 1, sites: 3, series: { energy: [-index] } } as never });
  const { selection, member } = changingRun(frame(0), { count, scene: async (index, options) => { asked.push({ frame: index, ...options }); await wait(); return frame(index); } },
    (document, index) => ({ ...document, selectionIndex: index, selectionRun: "run" }));
  return { asked, document: frame(0), boot: { __CAVITAS_SELECTION__: selection, __CAVITAS_MEMBER__: member } };
};

describe("a run's data", () => {
  it("answers for a structure on its own", async () => {
    const run = runOf(open(scene()));
    expect([run.frames, run.symbols]).toEqual([1, ["Cu", "O", "H"]]);
    expect(rounded(await run.positions(0))).toEqual([1, 1, 1, 2, 2, 2, 3, 3, 3]);
    expect(await run.cell(0)).toEqual([[10, 0, 0], [0, 10, 0], [0, 0, 10]]);
    expect(await run.property("energy")).toBeNull();
    await expect(run.positions(1)).rejects.toThrow("frame 1 is not one of this run's 1 frames");
  });

  it("answers any frame of a carried run, the caller's own, with a site the frame lacks as NaN", async () => {
    const present = btoa(String.fromCharCode(1, 1, 1, 1, 0, 1));
    const run = runOf(open(scene(10, { frames: framesOf(2, { present }), properties: { count: 2, sites: 3, series: { energy: [-1, -2] } } as never })));
    const second = await run.positions(1);
    expect(rounded(second)).toEqual([1.1, 1, 1, NaN, NaN, NaN, 3.1, 3, 3]);
    second.fill(0);
    expect(rounded(await run.positions(1))[0]).toBe(1.1);
    expect(await run.property("energy")).toEqual([-1, -2]);
  });

  it("gives the bonds beside each atom, with their lengths in the frame asked for, and the copies that stand in the box", async () => {
    const bonds = [{ start: 0, end: 1, strain: 0, order: 2 }], crossBonds = [{ start: 2, end: 0, image: [1, 1, 1], strain: 0, order: 1 }];
    const run = runOf(open(scene(10, { frames: framesOf(2), bonds, crossBonds } as never)));
    const first = await run.bonds(0), second = await run.bonds(1);
    expect([[...first.starts], [...first.sites], [...first.orders]]).toEqual([[0, 2, 3, 4], [1, 2, 0, 0], [2, 1, 2, 1]]);
    expect([...first.images]).toEqual([0, 0, 0, -1, -1, -1, 0, 0, 0, 1, 1, 1]);
    const at = async (frame: number, from: number, to: number, image: number[]) => {
      const places = await run.positions(frame);
      return Math.hypot(...image.map((cells, axis) => places[3 * to + axis] + 10 * cells - places[3 * from + axis]));
    };
    expect(second.distances[1]).toBeCloseTo(await at(1, 0, 2, [-1, -1, -1]), 4);
    first.sites.fill(9);
    expect([...(await run.bonds(0)).sites]).toEqual([1, 2, 0, 0]);
    expect([...await run.images(0)]).toEqual(Array(9).fill(0));
  });

  it("says which copy stands in a box that was moved, and finds the neighbours of the atoms asked for", async () => {
    const runtime = open(scene()), run = runOf(runtime);
    const { settings, patch } = useScene.of(runtime).getState();
    patch({ window: { ...settings.window, origin: [0.15, 0.15, 0.15] } });
    expect([...await run.images(0)]).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0]);
    expect([...await run.images(0, [1, 0])]).toEqual([0, 0, 0, 1, 1, 1]);
    await expect(run.images(0, [3])).rejects.toThrow("site 3 is not one of this run's 3 (0 to 2)");
    const { starts, sites, distances } = await run.neighbours(0, 2, { sites: [1] });
    expect([[...starts], [...sites].sort(), rounded(distances)]).toEqual([[0, 0, 2, 2], [0, 2], [1.732, 1.732]]);
    await expect(run.neighbours(0, 0)).rejects.toThrow("a distance in Å above zero, not 0");
  });

  it("is named the same whenever it is opened, and otherwise for another structure", () => {
    expect(runOf(open(scene())).id).toBe(runOf(open(scene())).id);
    expect(runOf(open(scene())).id).not.toBe(runOf(open(scene(11))).id);
  });

  it("answers a run whose cell changes from its host, each frame asked for once, and gathers its values", async () => {
    const { asked, document, boot } = growing(4);
    const runtime = open(document, boot), run = runOf(runtime);
    const { id } = run;
    expect(run.frames).toBe(4);
    const [, cell] = await Promise.all([run.positions(3), run.cell(3)]);
    expect(cell[0][0]).toBe(13);
    expect(asked.filter(({ frame }) => frame === 3)).toEqual([{ frame: 3, cellDamping: expect.any(Number) }]);
    expect(await run.property("energy")).toEqual([-0, -1, -2, -3]);
    setFrame(2, runtime);
    await vi.waitFor(() => expect(useScene.of(runtime).getState().document.selectionIndex).toBe(2));
    expect(run.id).toBe(id);
  });

  it("changes its snapshot when a hand turns a molecule or the smoothing changes, and not when the playhead moves", () => {
    const runtime = open(scene(10, { frames: framesOf(3) })), told = vi.fn();
    const before = runSnapshot(runtime);
    const stop = onRunChanged(runtime, told);
    setFrame(1, runtime);
    useScene.of(runtime).getState().patch({ fog: 0.2 });
    expect(runSnapshot(runtime)).toBe(before);
    useScene.of(runtime).setState({ framePoses: { 1: {} } });
    expect(runSnapshot(runtime)).not.toBe(before);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
  });
});

describe("a run handed over frame by frame", () => {
  it("shows each frame before it asks for the next, however slowly they come", async () => {
    let arrive = () => {};
    const { asked, document, boot } = growing(5, () => new Promise((done) => { arrive = done; }));
    const runtime = open(document, boot);
    expect(advanceFrames(1, runtime)).toBe(1);
    expect(advanceFrames(1, runtime)).toBe(0);
    expect(asked.map(({ frame }) => frame)).toEqual([1]);
    arrive();
    await vi.waitFor(() => expect(useSelection.of(runtime).getState().loading).toBeNull());
    expect(advanceFrames(1, runtime)).toBe(1);
    expect(frameIndex(runtime)).toBe(2);
  });
});

/** Two groups of two sites in one tile box from 0 to 65.535 Å, so a place `n` is `n` thousandths; site `s` of frame `f` stands at `100 f + s`. */
function streamed(span: number, frames: number) {
  const groupSites = Int32Array.of(2, 0, 3, 1), groupStarts = Int32Array.of(0, 2, 4), tileOf = Int32Array.of(0, 0, 0, 0);
  const piece = (group: number, listed: number[], index: number) => {
    const sites = new Uint16Array(listed.length * 2 * 3);
    listed.forEach((frame, at) => { for (let member = 0; member < 2; member += 1) sites.fill(100 * frame + groupSites[groupStarts[group] + member], (at * 2 + member) * 3, (at * 2 + member + 1) * 3); });
    const chunk: Chunk = { frames: listed.length, sites, memberTile: new Uint32Array(2), tiles: Uint32Array.of(0), extent: Float32Array.of(0, 0, 0, 65.535, 65.535, 65.535), boxes: new Uint16Array(listed.length * 6), bytes: 0 };
    return packChunk(chunk, index, group);
  };
  const network = vi.fn(async (path: string) => {
    const [kind, first, group] = path.split("/");
    const at = Number(first);
    return kind === "frame" ? piece(Number(group), [at], at) : piece(Number(group), Array.from({ length: Math.min(span, frames - at * span) }, (_, step) => at * span + step), at);
  });
  const source: FrameReadSource = { sites: 4, groups: 2, span, tileOf, groupSites, groupStarts, kept: () => false, stored: network, network, idle: () => Promise.resolve() };
  return { source, network, expected: (frame: number) => [0, 1, 2, 3].flatMap((site) => Array(3).fill((100 * frame + site) / 1000)) };
}

describe("frames of a fetched run read beside its playback", () => {
  const signal = new AbortController().signal;
  it("asks for one frame alone, and for each chunk once on a walk, also when every frame is asked for together", async () => {
    const { source, network, expected } = streamed(4, 10);
    const read = frameReader(source);
    expect(rounded(await read(7, signal))).toEqual(expected(7));
    expect(network.mock.calls.map(([path]) => path)).toEqual(["frame/7/0", "frame/7/1"]);
    network.mockClear();
    const walked = await Promise.all(Array.from({ length: 10 }, (_, frame) => read(frame, signal)));
    walked.forEach((positions, frame) => expect(rounded(positions)).toEqual(expected(frame)));
    expect(network.mock.calls.map(([path]) => path)).toEqual(["frame/0/0", "frame/0/1", "chunk/0/0", "chunk/0/1", "chunk/1/0", "chunk/1/1", "chunk/2/0", "chunk/2/1"]);
  });

  it("waits while the picture waits, stops when cancelled, and names a frame that did not come", async () => {
    const { source, network } = streamed(4, 10);
    let busy = true;
    const picture = restfulness(() => busy);
    const read = frameReader({ ...source, idle: picture.idle });
    const first = read(2, signal);
    await Promise.resolve();
    expect(network).not.toHaveBeenCalled();
    busy = false; picture.rest();
    await first;
    const stopped = new AbortController();
    stopped.abort(new Error("no longer wanted"));
    await expect(read(3, stopped.signal)).rejects.toThrow("no longer wanted");
    await expect(frameReader({ ...source, network: async () => null })(5, signal)).rejects.toThrow("frame 5 did not arrive");
  });
});

describe("a feature's work beside the page", () => {
  const who = { id: "org.example.msd", name: "MSD" }, standing = () => new AbortController();
  const document = () => scene(10, { frames: framesOf(6) });

  it("hands the host the command, the frames and the run, and gives back values, arrays and layers", async () => {
    const seen: ComputeRequest[] = [], done: number[] = [];
    const host = async (request: ComputeRequest) => { seen.push(request); request.progress(1, 2); return { arrays: { msd: { data: Float32Array.of(1), shape: [1] } } }; };
    const runtime = open(document(), { __CAVITAS_COMPUTE__: host });
    const answer = await compute(runtime, who, "msd", { sites: [1] }, { first: 1, last: 4, progress: (at) => done.push(at) }, standing().signal);
    expect(answer).toEqual({ values: {}, arrays: { msd: { data: Float32Array.of(1), shape: [1] } }, layers: {} });
    expect(seen[0]).toMatchObject({ feature: "org.example.msd", command: "msd", parameters: { sites: [1] }, first: 1, last: 4, snapshot: runSnapshot(runtime) });
    expect(done).toEqual([1]);
    await compute(runtime, who, "msd", {}, {}, standing().signal);
    expect([seen[1].first, seen[1].last]).toEqual([0, 5]);
  });

  it("is refused by name with no host, or for frames the run does not have", async () => {
    await expect(compute(open(document()), who, "msd", {}, {}, standing().signal)).rejects.toThrow('MSD asked for "msd", and this viewer has no Python');
    provideCompute(async () => ({}));
    await expect(compute(open(document()), who, "msd", {}, { last: 6 }, standing().signal)).rejects.toThrow("frames 0 to 6 are not in this run (0 to 5)");
  });

  it("ends at once when it is cancelled, when the feature goes, and when the coordinates change under it", async () => {
    const signals: AbortSignal[] = [];
    provideCompute((request) => { signals.push(request.signal); return new Promise(() => {}); });
    const runtime = open(document()), mine = standing(), feature = standing();
    const cancelled = compute(runtime, who, "msd", {}, { signal: mine.signal }, feature.signal);
    mine.abort(new Error("cancelled"));
    await expect(cancelled).rejects.toThrow("cancelled");
    const removed = compute(runtime, who, "msd", {}, {}, feature.signal);
    feature.abort(new Error("MSD was removed"));
    await expect(removed).rejects.toThrow("MSD was removed");
    const moved = compute(runtime, who, "msd", {}, {}, standing().signal);
    useScene.of(runtime).setState({ framePoses: { 1: {} } });
    await expect(moved).rejects.toThrow('the run changed while "msd" was working');
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});
