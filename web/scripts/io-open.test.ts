/** What `open` of cavitas/io does around the reader: its worker's life, the order of requests, cancelling and closing. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { open } from "../src/io";
import type { Request } from "../src/io/reader";

const scene = { version: 10 };
const summary = { frames: 3, changing: false, pages: [] as string[], scene };
const text = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value)).buffer as ArrayBuffer;
let answers: (request: Request) => ArrayBuffer | string | null;
let workers: FakeWorker[];

class FakeWorker {
  asked: Request[] = [];
  ended = false;
  onmessage?: (event: { data: ArrayBuffer | string }) => void;
  onerror?: (event: { message: string; preventDefault(): void }) => void;
  constructor() { workers.push(this); }
  postMessage(request: Request | string) {
    if (typeof request === "string") return;
    this.asked.push(request);
    const answer = answers(request);
    if (answer !== null) queueMicrotask(() => this.onmessage!({ data: answer }));
  }
  terminate() { this.ended = true; }
}

beforeEach(() => {
  workers = [];
  answers = (request) => request.ask === "open" ? text(summary) : text(request.ask === "resource" ? request.path : { frame: request.frame, damping: request.damping });
  vi.stubGlobal("Worker", FakeWorker);
});
afterEach(() => vi.unstubAllGlobals());

const file = new Uint8Array([1, 2, 3]);
const signal = () => new AbortController().signal;
const read = async (bytes: Promise<ArrayBuffer>) => new TextDecoder().decode(await bytes);

describe("a file opened in the browser", () => {
  it("keeps its reader for a run, until it is closed", async () => {
    const run = await open(file, "run.xyz");
    expect(file.byteLength).toBe(3);
    expect(await read(run.source.read({ kind: "frame", id: "2/0" }, signal()))).toBe("frame/2/0");
    expect(workers[0].ended).toBe(false);
    run.close();
    expect(workers[0].ended).toBe(true);
    await expect(run.source.read({ kind: "frame", id: "2/0" }, signal())).rejects.toThrow("run.xyz was closed");
  });

  it("keeps a structure's pages and no reader", async () => {
    answers = (request) => request.ask === "open" ? text({ ...summary, frames: 1, pages: ["scene/0/0"] }) : text("page");
    const structure = await open(file, "a.cif");
    expect(workers[0].ended).toBe(true);
    for (let time = 0; time < 2; time += 1) expect(await read(structure.source.read({ kind: "scene-page", id: "0/0" }, signal()))).toBe("page");
  });

  it("gives a run whose cell changes a scene a frame, as read unless damped", async () => {
    answers = ((plain) => (request: Request) => request.ask === "open" ? text({ ...summary, changing: true }) : plain(request))(answers);
    const { run } = await open(file, "npt.extxyz");
    expect(run!.frames).toBe(3);
    expect(await run!.scene(1)).toEqual({ frame: 1, damping: 1 });
    expect(await run!.scene(2, { cellDamping: 40 })).toEqual({ frame: 2, damping: 40 });
  });

  it("rejects with the reader's own words and ends its worker", async () => {
    answers = () => "CIF file contains no atom sites";
    await expect(open(file, "empty.cif")).rejects.toThrow(/^CIF file contains no atom sites$/);
    expect(workers[0].ended).toBe(true);
  });

  it("asks one thing at a time and never for what was cancelled while it waited", async () => {
    const run = await open(file, "run.xyz");
    const [worker] = workers;
    answers = () => null;
    const first = run.source.read({ kind: "chunk", id: "0/0" }, signal());
    const cancel = new AbortController();
    const second = run.source.read({ kind: "chunk", id: "1/0" }, cancel.signal);
    await vi.waitFor(() => expect(worker.asked).toHaveLength(2));
    cancel.abort();
    worker.onmessage!({ data: text("chunk") });
    expect(await read(first)).toBe("chunk");
    await expect(second).rejects.toThrow();
    expect(worker.asked).toHaveLength(2);
  });

  it("rejects what is being read when it is closed or its worker fails", async () => {
    const run = await open(file, "run.xyz");
    answers = () => null;
    const waiting = run.source.read({ kind: "chunk", id: "0/0" }, signal());
    await vi.waitFor(() => expect(workers[0].asked).toHaveLength(2));
    run.close();
    await expect(waiting).rejects.toThrow("closed while it was being read");
    const other = open(file, "other.xyz");
    await vi.waitFor(() => expect(workers[1].asked).toHaveLength(1));
    workers[1].onerror!({ message: "", preventDefault() {} });
    await expect(other).rejects.toThrow("its file did not load");
  });

  it("names the polyhedra a browser does not build", async () => {
    const run = await open(file, "run.xyz");
    await expect(run.source.read({ kind: "polyhedra", id: "" }, signal())).rejects.toThrow("a file opened in the browser has none");
  });
});
