import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readComputeAnswer, readNpy } from "../src/feature/answer";
import { changesOf } from "../src/feature/changes";
import { compute } from "../src/feature/compute";
import { disposeRuntime, type Runtime } from "../src/state/runtime";
import { useScene } from "../src/state/store";
import type { SceneDocument } from "../src/types";
import { framesOf, scene, viewer } from "./feature.fixture";

const asked = vi.hoisted(() => ({ questions: [] as Record<string, unknown>[], answer: (_question: any): unknown => ({}) }));
const fetched = vi.hoisted(() => ({ paths: [] as string[], bytes: new Map<string, ArrayBuffer>() }));
vi.mock("../src/lib/pythonChannel", () => ({
  KERNEL_TIMEOUT: 1, pythonChannel: () => "loopback", requestId: () => "work-1", sessionUrl: (route: string) => new URL(route, "http://here/"),
  askPython: async (route: string, { compute: question }: any) => {
    expect(route).toBe("compute");
    asked.questions.push(question);
    return asked.answer(question);
  },
}));
vi.mock("../src/state/piece-fetch", () => ({
  fetchPiece: async (url: string) => { fetched.paths.push(url); return { ok: fetched.bytes.has(url), bytes: fetched.bytes.get(url) ?? null }; },
}));

/** A `.npy` file as numpy writes one. */
function npy(data: Float32Array | Float64Array | Int32Array, shape: string): Uint8Array {
  const kind = data instanceof Float32Array ? "<f4" : data instanceof Float64Array ? "<f8" : "<i4";
  const header = `{'descr': '${kind}', 'fortran_order': False, 'shape': ${shape}, }`.padEnd(117) + "\n";
  const bytes = new Uint8Array(128 + data.byteLength);
  bytes.set([0x93, 0x4e, 0x55, 0x4d, 0x50, 0x59, 1, 0, 118, 0]);
  bytes.set(new TextEncoder().encode(header), 10);
  bytes.set(new Uint8Array(data.buffer), 128);
  return bytes;
}

const guest = { label: "g1", sites: [1, 2], center: [2.5, 2.5, 2.5], bodyOffsets: [[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]], angles: [0, 0, 0], shift: [0, 0, 0] };
const made: Runtime[] = [];
const open = (extra: Partial<SceneDocument>) => { const runtime = viewer(scene(10, extra)); made.push(runtime); return runtime; };
const who = { id: "org.example.msd", name: "MSD" };
beforeEach(() => { asked.questions = []; fetched.paths = []; fetched.bytes.clear(); });
afterEach(() => { for (const runtime of made.splice(0)) disposeRuntime(runtime); });

describe("what the page changed", () => {
  it("is nothing on a structure as it was opened", async () => {
    expect((await changesOf(open({ guests: [guest] as never }), 0, 0)).moved).toEqual([]);
  });

  it("is where a turned molecule stands, and only in the frames asked for", async () => {
    const single = open({ guests: [guest] as never });
    useScene.of(single).setState({ poses: { g1: { angles: [0, 0, 0], shift: [0, 0, 1] } } });
    const [{ frame, sites, positions }] = (await changesOf(single, 0, 0)).moved;
    expect([frame, sites]).toEqual([0, [1, 2]]);
    expect(positions.map((value) => Math.round(value * 1000) / 1000)).toEqual([2, 2, 3, 3, 3, 4]);
    const run = open({ guests: [guest] as never, frames: framesOf(4) });
    useScene.of(run).setState({ framePoses: { 1: { g1: { angles: [0, 0, 0], shift: [0, 0, 1] } }, 3: { g1: { angles: [0, 0, 0], shift: [0, 0, 1] } } } });
    expect((await changesOf(run, 0, 2)).moved.map((moved) => moved.frame)).toEqual([1]);
  });
});

describe("an answer's bytes", () => {
  it("are typed arrays with their shapes, wherever the file starts", () => {
    const file = npy(Float64Array.of(1, 2, 3, 4, 5, 6), "(2, 3)");
    const shifted = new Uint8Array(file.length + 3);
    shifted.set(file, 3);
    expect(readNpy(shifted.subarray(3))).toEqual({ data: Float64Array.of(1, 2, 3, 4, 5, 6), shape: [2, 3] });
    expect(readNpy(npy(Int32Array.of(7), "()")).shape).toEqual([]);
    expect(() => readNpy(new Uint8Array(200))).toThrow("no .npy file");
  });

  it("are read from one block, the arrays of a layer in their place", () => {
    const first = npy(Float32Array.of(1, 2), "(2,)"), second = npy(Float32Array.of(3), "(1,)");
    const text = new TextEncoder().encode(JSON.stringify({
      values: { mean: 1.5 }, layers: { path: { points: { space: "cartesian", values: { $array: "0" } }, tags: ["a"] } },
      arrays: { msd: [0, first.length] }, layerArrays: { 0: [192, second.length] },
    }));
    const files = Math.ceil((4 + text.length) / 64) * 64;
    const block = new Uint8Array(files + 192 + second.length);
    new DataView(block.buffer).setUint32(0, text.length, true);
    block.set(text, 4); block.set(first, files); block.set(second, files + 192);
    expect(readComputeAnswer(block.buffer)).toEqual({
      values: { mean: 1.5 }, arrays: { msd: { data: Float32Array.of(1, 2), shape: [2] } },
      layers: { path: { points: { space: "cartesian", values: Float32Array.of(3) }, tags: ["a"] } },
    });
  });
});

describe("a command run by the session behind the page", () => {
  const run = (runtime: Runtime, options = {}) => compute(runtime, who, "msd", { sites: [1] }, options, new AbortController().signal);

  it("is asked for, waited on through its progress, fetched and let go", async () => {
    const waits = [{ work: "work-1", seen: 1, progress: [1, 4], end: null }, { work: "work-1", seen: 1, progress: [1, 4], end: null },
      { work: "work-1", seen: 2, progress: [4, 4], end: { token: "t", values: { n: 1 }, layers: {}, arrays: { msd: 5 }, layerArrays: {} } }];
    asked.answer = ({ op }) => op === "wait" ? waits.shift() : { ok: true, work: "work-1" };
    fetched.bytes.set("http://here/frames/t/compute/5/0", npy(Float32Array.of(2), "(1,)").buffer as ArrayBuffer);
    const told: number[] = [];
    const answer = await run(open({ frames: framesOf(6) }), { first: 1, last: 4, progress: (done: number) => told.push(done) });
    expect(answer).toEqual({ values: { n: 1 }, arrays: { msd: { data: Float32Array.of(2), shape: [1] } }, layers: {} });
    expect(told).toEqual([1, 1, 4]);
    expect(asked.questions[0]).toMatchObject({ op: "run", work: "work-1", feature: who.id, command: "msd", parameters: { sites: [1] }, first: 1, last: 4, moved: [] });
    expect(asked.questions.map(({ op, seen }) => [op, seen])).toEqual([["run", undefined], ["wait", 0], ["wait", 1], ["wait", 1], ["release", undefined]]);
  });

  it("fails with the function's own sentence, and with a lost array's name", async () => {
    asked.answer = ({ op }) => op === "wait" ? { work: "work-1", seen: 0, end: { error: "ValueError: no water here" } } : { ok: true, work: "work-1" };
    await expect(run(open({}))).rejects.toThrow("ValueError: no water here");
    asked.answer = ({ op }) => op === "wait" ? { work: "work-1", seen: 0, end: { token: "t", values: {}, layers: {}, arrays: { msd: 9 }, layerArrays: {} } } : { ok: true, work: "work-1" };
    await expect(run(open({}))).rejects.toThrow('the array "msd" did not arrive');
    asked.answer = () => ({ ok: false, error: "the session serving this page did not answer" });
    await expect(run(open({}))).rejects.toThrow("did not answer");
  });

  it("is cancelled in Python when the page cancels it", async () => {
    const stop = new AbortController();
    let waited: (told: unknown) => void = () => {};
    asked.answer = ({ op }) => {
      if (op === "wait") return new Promise((told) => { waited = told; setTimeout(() => stop.abort(new Error("no longer wanted"))); });
      if (op === "cancel") waited({ work: "work-1", seen: 0, end: { error: "cancelled" } });
      return { ok: true, work: "work-1" };
    };
    await expect(run(open({}), { signal: stop.signal })).rejects.toThrow("no longer wanted");
    await vi.waitFor(() => expect(asked.questions.map(({ op }) => op)).toEqual(["run", "wait", "cancel", "release"]));
  });
});
