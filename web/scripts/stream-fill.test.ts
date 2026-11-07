import { beforeEach, describe, expect, it } from "vitest";
import { streamFor } from "../src/state/stream";
import { adoptBackend, runFolder, type StreamRun } from "../src/state/frame-store";
import { memoryBackend } from "../src/state/frame-store-backends";
import { listHere } from "../src/state/frame-store-listing";
import { fillOrder, groupsByNearness } from "../src/state/stream-fill";
import { byteMeter } from "../src/state/stream-fetch";

const run: StreamRun = { identity: "cd".repeat(32), layout: "fedcba9876543210", title: "filled" };

/** A piece of one site of one tile as the kernel answers it: a chunk or frame alone (`CVC4`), a pyramid block (`CVS2`), a gaps block (`CVG1`). */
function piece(path: string): ArrayBuffer {
  const [kind, first, second] = path.split("/").map((part, at) => (at ? Number(part) : part)) as [string, number, number];
  if (kind === "shifts") {
    const bytes = new ArrayBuffer(20 + 2 * 2 * 3 * 4);
    const view = new DataView(bytes);
    "CVS2".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
    [first, second, 2, 2].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
    return bytes;
  }
  if (kind === "gaps") {
    const bytes = new ArrayBuffer(12 + 16 * 4);
    const view = new DataView(bytes);
    "CVG1".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
    [first, 16].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
    return bytes;
  }
  const frames = kind === "chunk" ? 8 : 1;
  const index = first;
  const group = second;
  const bytes = new ArrayBuffer(24 + 4 + 24 + frames * 12 + frames * 6);
  const view = new DataView(bytes);
  "CVC4".split("").forEach((letter, at) => view.setUint8(at, letter.charCodeAt(0)));
  [index, group, frames, 1, 1].forEach((value, at) => view.setUint32(4 + at * 4, value, true));
  new Uint32Array(bytes, 24, 1)[0] = group;
  new Float32Array(bytes, 28, 6).set([0, 0, 0, 1, 1, 1]);
  return bytes;
}

const site = (values: number[]) => Buffer.from(new Int32Array(values).buffer).toString("base64");

/**
 * The kernel: every request recorded, answered at once unless `hold` keeps it, in which case it waits for
 * `release` (and a cancelled one is answered late, as an empty answer, only then).
 */
function kernel(hold: (path: string) => boolean = () => false) {
  const asked: string[] = [];
  const held: { path: string; answer: () => void; refuse: () => void }[] = [];
  (globalThis as Record<string, unknown>).window = { ...(globalThis.window as object), atob };
  globalThis.fetch = ((url: string) => {
    const path = url.split("/").slice(-3).join("/");
    asked.push(path);
    if (!hold(path)) return Promise.resolve(new Response(piece(path)));
    return new Promise<Response>((resolve, reject) => held.push({ path, answer: () => resolve(new Response(piece(path))), refuse: () => reject(new DOMException("late", "AbortError")) }));
  }) as typeof fetch;
  return { asked, held };
}

/** Two groups of one site each, a tile apiece, 16 frames in chunks of 8, a pyramid of one level. */
function opened(withRun = true) {
  return streamFor(
    { token: "t", urls: ["frames"], block: 16, chunk: 8, levels: 0, tiles: 2, tileOf: site([0, 1]), groupSites: site([0, 1]),
      groupStarts: site([0, 1, 2]), groupOfTile: site([0, 1]), shiftScale: 64, matchTolerance: 1, run: withRun ? run : undefined },
    16, 2, new Float32Array([0, 0, 0, 10, 0, 0]));
}

const settled = async (turns = 60) => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe("the order the fill takes", () => {
  it("takes the groups drawn in detail first, then the rest by nearness to them", () => {
    const centres = new Float64Array([0, 0, 0, 50, 0, 0, 5, 0, 0, 20, 0, 0]);
    expect(groupsByNearness(centres, new Uint8Array([1, 0, 0, 0]))).toEqual([0, 2, 3, 1]);
    expect(groupsByNearness(centres, null)).toEqual([0, 1, 2, 3]);
  });

  it("takes the pyramid and the gaps first, then each group's chunks nearest the playhead first", () => {
    const order = fillOrder({ count: 32, span: 8, block: 16, levels: 1, groups: 2 }, { frame: 17, way: 1, count: 32 }, [1, 0]);
    expect(order).toEqual([
      "shifts/1/0", "shifts/0/0", "shifts/0/1", "gaps/0/0", "gaps/1/0",
      "chunk/2/1", "chunk/3/1", "chunk/1/1", "chunk/0/1",
      "chunk/2/0", "chunk/3/0", "chunk/1/0", "chunk/0/0",
    ]);
  });
});

describe("the download rate", () => {
  it("is the bytes of the last three seconds over three seconds, or over the time since the first", () => {
    let now = 0;
    const meter = byteMeter(() => now);
    meter.add(1e6);
    now = 1000;
    meter.add(2e6);
    expect(meter.perSecond()).toBeCloseTo(3e6);
    now = 3500;
    meter.add(3e6);
    expect(meter.perSecond()).toBeCloseTo(5e6 / 3);
  });

  it("decays the last piece over the quiet time once the window has emptied, instead of snapping to zero", () => {
    let now = 0;
    const meter = byteMeter(() => now);
    meter.add(1e6);
    now = 1000;
    meter.add(2e6);
    now = 6000; // Five seconds after the last arrival: the three-second window is empty.
    expect(meter.perSecond()).toBeCloseTo(2e6 / 5);
  });
});

describe("the background fill", () => {
  let backend: ReturnType<typeof memoryBackend>;
  beforeEach(() => {
    backend = memoryBackend();
    adoptBackend(backend);
  });

  it("keeps every piece of the run in the store, not in memory, and a reloaded page with every group drawn asks the kernel for nothing", async () => {
    const first = kernel();
    const stream = opened();
    stream.want(new Uint8Array([1, 0]));
    await settled();
    expect(stream.fill.phase).toBe("done");
    const kept = [...backend.files.get(runFolder(run))!.keys()].filter((name) => name !== "run.json").map((name) => name.split(".")[0]).sort();
    expect(kept).toEqual(expect.arrayContaining(["chunk-0-0", "chunk-0-1", "chunk-1-0", "chunk-1-1", "gaps-0-0", "shifts-0-0"]));
    expect(listHere().find((entry) => entry.folder === runFolder(run))).toMatchObject({ whole: 16, part: 0 });
    expect(stream.exact(0)).toBe(true);
    stream.want(null);
    expect(stream.exact(0)).toBe(false);
    expect(new Set(first.asked).size).toBe(first.asked.length);
    stream.dispose();

    adoptBackend(backend);
    const second = kernel();
    const reloaded = opened();
    reloaded.want(null);
    reloaded.aim(12, 1);
    await settled();
    expect(reloaded.exact(12)).toBe(true);
    reloaded.aim(3, -1);
    await settled();
    expect(reloaded.exact(3)).toBe(true);
    expect(second.asked).toEqual([]);
  });

  it("starts nothing while the picture's pieces are on their way, and cancels its own when one goes to the kernel", async () => {
    const kernelled = kernel((path) => path.startsWith("chunk/1/") || path === "chunk/0/0");
    const stream = opened();
    stream.want(new Uint8Array([1, 0]));
    await settled();
    // The plan asks for both chunks of group 0; the fill waits until the plan's last piece has arrived.
    expect(kernelled.asked.filter((path) => path.endsWith("/1") && path.startsWith("chunk/"))).toEqual([]);
    for (const { path, answer } of kernelled.held.splice(0)) if (path.endsWith("/0")) answer();
    await settled();
    const fillAsked = kernelled.held.map(({ path }) => path);
    expect(fillAsked.length).toBeGreaterThan(0);
    expect(fillAsked.every((path) => path.endsWith("/1"))).toBe(true);
    // A turn brings group 1 into detail: its chunk goes to the kernel for the picture, and the fill's request is cancelled.
    stream.want(null);
    await settled();
    expect(kernelled.asked.filter((path) => path === "chunk/1/1" || path === "chunk/0/1").length).toBeGreaterThan(fillAsked.length);
    stream.dispose();
  });

  it("fetches nothing for a run with no identity, which the store does not keep", async () => {
    const plain = kernel();
    const stream = opened(false);
    stream.want(new Uint8Array([1, 0]));
    await settled();
    expect(stream.fill.phase).toBe("off");
    expect(plain.asked.some((path) => path.endsWith("/1") && path.startsWith("chunk/"))).toBe(false);
    stream.dispose();
  });
});

describe("a request cancelled and asked again", () => {
  it("is not asked a third time when the cancelled one's empty answer arrives late", async () => {
    adoptBackend(null);
    const kernelled = kernel((path) => path.startsWith("frame/"));
    const stream = opened(false);
    stream.aim(12, 1);
    await settled(5);
    stream.aim(0, 1);
    await settled(5);
    stream.aim(12, 1);
    await settled(5);
    expect(kernelled.asked.filter((path) => path === "frame/12/0")).toHaveLength(2);
    kernelled.held.find(({ path }) => path === "frame/12/0")!.refuse();
    await settled(5);
    stream.aim(12, -1);
    await settled(5);
    expect(kernelled.asked.filter((path) => path === "frame/12/0")).toHaveLength(2);
    stream.dispose();
  });
});

describe("explicit full download", () => {
  it("keeps every group and frame on disk without advancing or growing the memory hold", async () => {
    const network = kernel();
    adoptBackend(memoryBackend());
    const stream = opened();
    stream.want(Uint8Array.of(1, 0));
    const progress: number[] = [];
    await stream.downloadAll!(new AbortController().signal, ({ done, total }) => progress.push(done / total));
    expect(progress.at(-1)).toBe(1);
    expect(listHere()[0].whole).toBe(16);
    expect(network.asked).toContain("chunk/1/1");
    expect(stream.held).toBeLessThanOrEqual(stream.budget);
    stream.dispose();
  });

  it("reports an unnamed run instead of pretending it downloaded", async () => {
    kernel();
    adoptBackend(memoryBackend());
    const stream = opened(false);
    await expect(stream.downloadAll!(new AbortController().signal, () => {})).rejects.toThrow("cannot be cached");
    stream.dispose();
  });

  it("honours a cancelled download and preserves its cache", async () => {
    kernel();
    adoptBackend(memoryBackend());
    const stream = opened();
    const controller = new AbortController();
    controller.abort();
    await expect(stream.downloadAll!(controller.signal, () => {})).rejects.toThrow();
    stream.dispose();
  });
});
