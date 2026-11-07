import { beforeEach, describe, expect, it } from "vitest";
import { adoptBackend, clearRuns, fileOf, parseFile, runFolder, storedFetcher, useFrameStore, type StreamRun } from "../src/state/frame-store";
import { coverage, listHere, listRuns } from "../src/state/frame-store-listing";
import { memoryBackend } from "../src/state/frame-store-backends";

const run: StreamRun = { identity: "ab".repeat(32), layout: "0123456789abcdef", title: "a run" };
const shape = { count: 256, sites: 9000, groups: 3, span: 64 };

/** The kernel: a piece's bytes are its path, and every request is counted. */
function kernel() {
  const asked: string[] = [];
  const fetch = async (path: string) => {
    asked.push(path);
    return new TextEncoder().encode(`piece ${path}`).buffer as ArrayBuffer;
  };
  return { asked, fetch };
}

const settled = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};
const text = (bytes: ArrayBuffer | null) => (bytes ? new TextDecoder().decode(bytes) : null);
const signal = () => new AbortController().signal;

describe("the frame store's keys", () => {
  it("files a piece under its locator and length, and reads both back", () => {
    expect(fileOf("chunk/12/5", 205312)).toBe("chunk-12-5.205312");
    expect(parseFile("chunk-12-5.205312")).toEqual({ path: "chunk/12/5", kind: "chunk", first: 12, second: 5, bytes: 205312 });
    expect(parseFile("shifts-3-0.88")?.path).toBe("shifts/3/0");
    expect(parseFile("run.json")).toBeNull();
    expect(parseFile("chunk-1-2")).toBeNull();
  });

  it("names a run by its identity and the cut it was served under", () => {
    expect(runFolder(run)).toBe(`${run.identity}-${run.layout}`);
    expect(runFolder({ ...run, layout: "ffffffffffffffff" })).not.toBe(runFolder(run));
  });

  it("counts frames kept by every group and by some", () => {
    const names = ["chunk-0-0.10", "chunk-0-1.10", "chunk-0-2.10", "chunk-1-0.10", "frame-200-0.4", "frame-200-1.4", "frame-200-2.4", "gaps-0-0.7", "run.json"];
    expect(coverage(names, shape)).toEqual({ bytes: 59, pieces: 8, whole: 65, part: 64 });
    expect(coverage(names, null)).toEqual({ bytes: 59, pieces: 8, whole: null, part: null });
  });
});

describe("pieces read from the store before the kernel", () => {
  let backend: ReturnType<typeof memoryBackend>;
  beforeEach(() => {
    backend = memoryBackend();
    adoptBackend(backend);
  });

  it("fetches a piece once, keeps it, and after a reload reads it with no fetch", async () => {
    const first = kernel();
    const page = storedFetcher(first.fetch, run, shape);
    expect(text(await page("chunk/1/0", signal()))).toBe("piece chunk/1/0");
    await settled();
    expect(first.asked).toEqual(["chunk/1/0"]);
    expect([...backend.files.get(runFolder(run))!.keys()].sort()).toEqual(["chunk-1-0.15", "run.json"]);
    page.close();

    adoptBackend(backend);
    const second = kernel();
    const reloaded = storedFetcher(second.fetch, run, shape);
    expect(text(await reloaded("chunk/1/0", signal()))).toBe("piece chunk/1/0");
    expect(text(await reloaded("chunk/2/0", signal()))).toBe("piece chunk/2/0");
    expect(second.asked).toEqual(["chunk/2/0"]);
  });

  it("never reads a piece filed under another cut of the same input", async () => {
    storedFetcher(kernel().fetch, run, shape)("chunk/1/0", signal());
    await settled();
    const recut = kernel();
    await storedFetcher(recut.fetch, { ...run, layout: "ffffffffffffffff" }, shape)("chunk/1/0", signal());
    expect(recut.asked).toEqual(["chunk/1/0"]);
  });

  it("lists each run with its size, the frames it covers and its last use", async () => {
    const page = storedFetcher(kernel().fetch, run, shape);
    for (const group of [0, 1, 2]) await page(`chunk/0/${group}`, signal());
    await page("chunk/1/0", signal());
    await settled();
    const listed = await listRuns();
    expect(listed).toHaveLength(1);
    const [entry] = listed!;
    expect(entry.record).toMatchObject({ ...run, ...shape });
    expect(entry.record!.used).toBeGreaterThan(Date.now() - 60_000);
    expect(entry).toMatchObject({ pieces: 4, bytes: 4 * 15, whole: 64, part: 64 });
    expect(listHere()).toEqual(listed);
  });

  it("lists the run on screen at once, kept before a reload, whatever the store is doing", async () => {
    const first = storedFetcher(kernel().fetch, run, shape);
    for (const group of [0, 1, 2]) await first(`chunk/0/${group}`, signal());
    await settled();
    first.close();
    const page = storedFetcher(kernel().fetch, run, shape);
    await page("chunk/0/0", signal());
    // The store stops answering: the run on screen is still listed, from what the page knows it keeps.
    backend.runs = () => new Promise(() => {});
    backend.names = () => new Promise(() => {});
    expect(listHere()).toHaveLength(1);
    expect(listHere()[0]).toMatchObject({ folder: runFolder(run), pieces: 3, whole: 64 });
    page.close();
  });

  it("lists every run when one run's record cannot be read", async () => {
    const other = { ...run, identity: "cd".repeat(32) };
    for (const named of [run, other]) {
      const page = storedFetcher(kernel().fetch, named, shape);
      await page("chunk/0/0", signal());
      await settled();
      page.close();
    }
    const read = backend.read;
    backend.read = async (folder, name) => {
      if (name === "run.json" && folder === runFolder(run)) throw new DOMException("rewritten while read", "NotReadableError");
      return read(folder, name);
    };
    const listed = await listRuns();
    expect(listed!.map((entry) => [entry.folder, entry.record?.identity ?? null, entry.pieces]).sort()).toEqual(
      [[runFolder(run), null, 1], [runFolder(other), other.identity, 1]].sort(),
    );
  });

  it("keeps a piece handed to a worker whole, from the worker's hold, though the page's bytes are gone mid-write", async () => {
    const slow = memoryBackend();
    const write = slow.write;
    slow.write = async (...given) => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      return write(...given);
    };
    adoptBackend(slow);
    const worker = new Map<string, ArrayBuffer>();
    const page = storedFetcher(kernel().fetch, run, shape, (path) => path.startsWith("chunk/"));
    page.holding((path) => {
      const bytes = worker.get(path);
      return bytes ? { length: bytes.byteLength, bytes: async () => bytes.slice(0) } : null;
    });
    for (const path of ["chunk/0/0", "chunk/0/1", "shifts/3/0"]) {
      const bytes = (await page(path, signal()))!;
      if (!path.startsWith("chunk/")) continue;
      worker.set(path, bytes.slice(0));
      structuredClone(bytes, { transfer: [bytes] });
      expect(bytes.byteLength).toBe(0);
    }
    await settled();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const kept = slow.files.get(runFolder(run))!;
    for (const path of ["chunk/0/0", "chunk/0/1", "shifts/3/0"]) expect(text(kept.get(fileOf(path, `piece ${path}`.length))!)).toBe(`piece ${path}`);
    page.close();
  });

  it("fetches again, and keeps again, a piece whose file came back short", async () => {
    const first = kernel();
    const page = storedFetcher(first.fetch, run, shape);
    await page("chunk/2/0", signal());
    await settled();
    page.close();
    backend.files.get(runFolder(run))!.set(fileOf("chunk/2/0", 15), new ArrayBuffer(0));
    const second = kernel();
    const again = storedFetcher(second.fetch, run, shape);
    expect(text(await again("chunk/2/0", signal()))).toBe("piece chunk/2/0");
    await settled();
    expect(second.asked).toEqual(["chunk/2/0"]);
    expect(text(backend.files.get(runFolder(run))!.get(fileOf("chunk/2/0", 15))!)).toBe("piece chunk/2/0");
    again.close();
    const third = kernel();
    const reloaded = storedFetcher(third.fetch, run, shape);
    expect(text(await reloaded("chunk/2/0", signal()))).toBe("piece chunk/2/0");
    expect(third.asked).toEqual([]);
    reloaded.close();
  });

  it("removes nothing until it is cleared, and then one run or all", async () => {
    const other = { ...run, identity: "cd".repeat(32) };
    const pages = [storedFetcher(kernel().fetch, run, shape), storedFetcher(kernel().fetch, other, shape)];
    for (let index = 0; index < 50; index += 1) for (const page of pages) await page(`frame/${index}/0`, signal());
    await settled();
    for (const page of pages) page.close();
    expect(backend.files.get(runFolder(run))!.size).toBe(51);
    expect(backend.files.get(runFolder(other))!.size).toBe(51);

    await clearRuns(runFolder(run));
    expect(backend.files.has(runFolder(run))).toBe(false);
    expect(backend.files.get(runFolder(other))!.size).toBe(51);
    await clearRuns(null);
    expect(backend.files.size).toBe(0);
  });

  it("keeps the pieces the disk fell behind on, from memory, once the queue drains; the reload asks for none", async () => {
    const slow = memoryBackend();
    const write = slow.write;
    slow.write = async (...given) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return write(...given);
    };
    adoptBackend(slow, 40);
    const network = kernel();
    const page = storedFetcher(network.fetch, run, shape);
    const memory = new Map<string, ArrayBuffer>();
    page.holding((path) => {
      const bytes = memory.get(path);
      return bytes ? { length: bytes.byteLength, bytes: () => bytes } : null;
    });
    const paths = Array.from({ length: 12 }, (_, frame) => `frame/${frame}/0`);
    await Promise.all(
      paths.map(async (path) => {
        const bytes = await page(path, signal());
        memory.set(path, bytes!);
      }),
    );
    expect(useFrameStore.getState().skipped).toBeGreaterThan(0);
    for (let turn = 0; turn < 200 && useFrameStore.getState().skipped; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    await settled();
    expect(useFrameStore.getState().skipped).toBe(0);
    const kept = [...slow.files.get(runFolder(run))!.keys()].filter((name) => name !== "run.json");
    expect(kept.sort()).toEqual(paths.map((path) => fileOf(path, memory.get(path)!.byteLength)).sort());
    page.close();

    adoptBackend(slow, 40);
    const reload = kernel();
    const reloaded = storedFetcher(reload.fetch, run, shape);
    for (const path of paths) expect(text(await reloaded(path, signal()))).toBe(`piece ${path}`);
    expect(reload.asked).toEqual([]);
  });

  it("a run cleared while it plays fetches again and is kept again", async () => {
    const network = kernel();
    const page = storedFetcher(network.fetch, run, shape);
    await page("chunk/0/0", signal());
    await settled();
    await clearRuns(null);
    await page("chunk/0/0", signal());
    await settled();
    expect(network.asked).toEqual(["chunk/0/0", "chunk/0/0"]);
    expect(backend.files.get(runFolder(run))!.has("chunk-0-0.15")).toBe(true);
  });
});

describe("a store that cannot keep frames", () => {
  it("full: says so, keeps reading what it holds, stops writing, and the kernel serves the rest", async () => {
    const backend = memoryBackend(40);
    adoptBackend(backend);
    const network = kernel();
    const page = storedFetcher(network.fetch, run, shape);
    await page("chunk/0/0", signal());
    await settled();
    await page("chunk/0/1", signal());
    await settled();
    expect(useFrameStore.getState().status).toBe("full");
    expect(useFrameStore.getState().reason).toMatch(/QuotaExceededError/);
    await page("chunk/0/2", signal());
    await settled();
    expect(text(await page("chunk/0/0", signal()))).toBe("piece chunk/0/0");
    expect(text(await page("chunk/0/1", signal()))).toBe("piece chunk/0/1");
    expect(network.asked).toEqual(["chunk/0/0", "chunk/0/1", "chunk/0/2", "chunk/0/1"]);
    expect([...backend.files.get(runFolder(run))!.keys()].filter((name) => name !== "run.json")).toEqual(["chunk-0-0.15"]);

    await clearRuns(null);
    expect(useFrameStore.getState().status).toBe("ready");
  });

  it("refused: reads and writes nothing, and every piece comes from the kernel", async () => {
    adoptBackend(null);
    const network = kernel();
    const page = storedFetcher(network.fetch, run, shape);
    await page("chunk/0/0", signal());
    await page("chunk/0/0", signal());
    expect(network.asked).toEqual(["chunk/0/0", "chunk/0/0"]);
    expect(useFrameStore.getState().status).toBe("refused");
  });

  it("a run with no identity is not kept, and the app is told", async () => {
    const backend = memoryBackend();
    adoptBackend(backend);
    const network = kernel();
    const before = useFrameStore.getState().unnamed;
    const page = storedFetcher(network.fetch, undefined, shape);
    expect(useFrameStore.getState().unnamed).toBe(before + 1);
    await page("chunk/0/0", signal());
    await page("chunk/0/0", signal());
    await settled();
    expect(network.asked).toHaveLength(2);
    expect(backend.files.size).toBe(0);
    page.close();
    expect(useFrameStore.getState().unnamed).toBe(before);
  });
});
