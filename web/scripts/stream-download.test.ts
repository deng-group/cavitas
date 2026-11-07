import { afterEach, expect, it, vi } from "vitest";
import { adoptBackend, type Fetcher } from "../src/state/frame-store";
import { memoryBackend } from "../src/state/frame-store-backends";
import { downloadPieces, downloadRun, type DownloadProgress } from "../src/state/stream-download";

afterEach(() => vi.useRealTimers());

it("counts the entire saved run while early requests and existing writes are still pending", async () => {
  vi.useFakeTimers();
  adoptBackend(memoryBackend());
  const saved = new Set(["last"]);
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  const fetcher = {
    known: async () => {}, room: async () => Infinity,
    kept: (path: string) => saved.has(path),
    missing: (path: string) => !["first", "external"].includes(path) && !saved.has(path),
    fill: async (path: string) => { await blocked; saved.add(path); return 4; },
  } as Fetcher;
  const updates: DownloadProgress[] = [];
  const controller = new AbortController();
  const caching = downloadPieces(fetcher, ["first", "second", "external", "last"], async () => null,
    controller.signal, (value) => updates.push(value));
  await vi.advanceTimersByTimeAsync(0);
  expect(updates[0]).toMatchObject({ done: 1, total: 4 });
  // A pre-existing writer commits a later piece while both cache workers wait.
  saved.add("external");
  await vi.advanceTimersByTimeAsync(250);
  expect(updates.at(-1)).toMatchObject({ done: 2, total: 4 });
  saved.add("first"); release();
  await vi.advanceTimersByTimeAsync(20);
  await caching;
  expect(updates.at(-1)).toMatchObject({ done: 4, total: 4 });
  expect(vi.getTimerCount()).toBe(0);
});

it("finishes the viewpoint across the trajectory before starting the remaining groups", async () => {
  vi.useFakeTimers();
  adoptBackend(memoryBackend());
  const saved = new Set<string>();
  const asked: string[] = [];
  let releaseView!: () => void;
  let releaseRest!: () => void;
  const viewGate = new Promise<void>((resolve) => { releaseView = resolve; });
  const restGate = new Promise<void>((resolve) => { releaseRest = resolve; });
  const fetcher = {
    known: async () => {}, room: async () => Infinity,
    kept: (path: string) => saved.has(path), missing: (path: string) => !saved.has(path),
    fill: async (path: string, signal: AbortSignal, from: (path: string, signal: AbortSignal) => Promise<ArrayBuffer | null>) => {
      await from(path, signal); saved.add(path); return 4;
    },
  } as Fetcher;
  const updates: DownloadProgress[] = [];
  const network = async (path: string) => {
    asked.push(path);
    if (path === "chunk/0/1") await viewGate;
    if (path.startsWith("chunk/") && path.endsWith("/0")) await restGate;
    return new ArrayBuffer(4);
  };
  const caching = downloadRun(fetcher, { count: 16, span: 8, block: 16, levels: 0, groups: 2 },
    { frame: 8, way: 1, count: 16, loop: true }, Uint8Array.of(0, 1), network,
    new AbortController().signal, (value) => updates.push(value));
  await vi.advanceTimersByTimeAsync(0);
  expect(asked.filter((path) => path.startsWith("chunk/"))).toEqual(["chunk/1/1", "chunk/0/1"]);
  releaseView();
  await vi.advanceTimersByTimeAsync(0);
  expect(updates.some(({ viewDone, viewTotal, done, total }) => viewDone === viewTotal && done < total)).toBe(true);
  expect(asked.filter((path) => path.startsWith("chunk/")).slice(2)).toEqual(["chunk/1/0", "chunk/0/0"]);
  releaseRest();
  await caching;
  expect(updates.at(-1)?.done).toBe(updates.at(-1)?.total);
  expect(vi.getTimerCount()).toBe(0);
});
