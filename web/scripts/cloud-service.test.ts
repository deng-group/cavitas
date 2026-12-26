import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { connect, type AddressInfo } from "node:net";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CloudService } from "../src/cloud/service";
import { Replica, type Change } from "../src/link/replica";

let root: string;
let service: CloudService;

/** One request line to the service's socket, and its one reply. */
function ask(body: Record<string, unknown>, secret = service.secret): Promise<Record<string, unknown>> {
  return new Promise((done, fail) => {
    const socket = connect(service.socket);
    let got = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      got += chunk;
      if (got.includes("\n")) {
        socket.end();
        done(JSON.parse(got.slice(0, got.indexOf("\n"))));
      }
    });
    socket.on("error", fail);
    socket.write(`${JSON.stringify({ ...body, secret })}\n`);
  });
}

/** Watch the service's changes: `ready` once the service says it is watching, `seen` once `count` changes came. */
/** The first `count` changes `peer` hears of, or of those to a field ending in `field`: a file's hash comes when it is ready. */
function watch(peer: string, count: number, field = ""): { ready: Promise<void>; seen: Promise<Change[]> } {
  let ready!: () => void;
  const watching = new Promise<void>((done) => { ready = done; });
  const seen = new Promise<Change[]>((done, fail) => {
    const socket = connect(service.socket);
    const changes: Change[] = [];
    let got = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      got += chunk;
      let end: number;
      while ((end = got.indexOf("\n")) >= 0) {
        const line = JSON.parse(got.slice(0, end));
        got = got.slice(end + 1);
        if (line.event === "watching") ready();
        if (line.event === "change" && line.change.field.endsWith(field)) changes.push(line.change);
        if (changes.length >= count) {
          socket.destroy();
          done(changes);
        }
      }
    });
    socket.on("error", fail);
    socket.write(`${JSON.stringify({ route: "events", peer, secret: service.secret })}\n`);
  });
  return { ready: watching, seen };
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "cavitas-cloud-"));
  writeFileSync(join(root, "a.cif"), "data_a\n_cell_length_a 10\n");
  service = new CloudService({ dir: join(root, "agent"), state: join(root, "state.json"), host: "login1", pulled: join(root, "pulled") });
  await service.start();
});

/** A Mac on the events stream that answers each pull with `answer`; `ready` once the service says it is watching. */
function mac(peer: string, answer: (asked: Record<string, unknown>) => void): { ready: Promise<void>; stop: () => void } {
  const socket = connect(service.socket);
  let got = "";
  const ready = new Promise<void>((done) => {
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      got += chunk;
      let end: number;
      while ((end = got.indexOf("\n")) >= 0) {
        const line = JSON.parse(got.slice(0, end));
        got = got.slice(end + 1);
        if (line.event === "watching") done();
        if (line.event === "pull") answer(line);
      }
    });
  });
  socket.write(`${JSON.stringify({ route: "events", peer, secret: service.secret })}\n`);
  return { ready, stop: () => socket.destroy() };
}

afterEach(() => {
  service.stop();
  rmSync(root, { recursive: true, force: true });
});

describe("cloud cavitas", () => {
  it("writes a descriptor only its account can read, and refuses a request without the secret", async () => {
    const record = JSON.parse(readFileSync(service.descriptor, "utf8"));
    expect(record).toMatchObject({ kind: "cloud", host: "login1", peer: "cloud:login1", socket: service.socket });
    expect(await ask({ route: "app", method: "app.state" }, "wrong")).toMatchObject({ ok: false });
  });

  it("answers the Workspace messages the Mac app answers", async () => {
    const opened = await ask({ route: "app", method: "tab.open", params: { path: join(root, "a.cif") } });
    expect(opened).toMatchObject({ ok: true, pane: "cloud:login1#1" });
    const split = await ask({ route: "app", method: "group.split", params: { pane: opened.pane, direction: "right" } });
    expect(split.strip).toHaveLength(1);
    await ask({ route: "app", method: "group.set", params: { distribution: "normalize", link: { zoom: false } } });
    await ask({ route: "app", method: "view.set", params: { pane: opened.pane, frame: 3, options: { background: "#101010" }, by: "cloud astra" } });
    const view = await ask({ route: "app", method: "view.state", params: { pane: opened.pane } });
    expect(view).toMatchObject({ frame: 3, options: { background_color: "#101010" }, set_by: { background_color: { by: "cloud astra" } } });
    const state = await ask({ route: "app", method: "app.state" });
    expect(state).toMatchObject({ distribution: "normalize", link: { zoom: false, rotation: true } });
    expect(await ask({ route: "app", method: "app.capture" })).toMatchObject({ ok: false });
    expect(await ask({ route: "app", method: "tab.open", params: { path: join(root, "missing.cif") } })).toMatchObject({ ok: false, error: expect.stringContaining("has no file") });
  });

  it("takes a peer's changes, answers its hello with the Workspace, and passes each change to the other peers only", async () => {
    await ask({ route: "app", method: "tab.open", params: { path: join(root, "a.cif") } });
    const mac = new Replica("app:mac");
    // The tab's file is hashed in the background and its hash lands as a change of its own; the watchers below wait for it to have landed.
    let hello = await ask({ route: "link", method: "hello", peer: "app:mac", kind: "app", host: "mac", ws: "main", changes: [] });
    while (!(hello.changes as Change[]).some((change) => change.field.startsWith("tab/") && (change.value as { source?: { hash?: string } })?.source?.hash)) {
      await new Promise((settle) => setTimeout(settle, 20));
      hello = await ask({ route: "link", method: "hello", peer: "app:mac", kind: "app", host: "mac", ws: "main", changes: [] });
    }
    for (const change of hello.changes as Change[]) mac.apply(change);
    expect(mac.tabs("main").size).toBe(1);
    const other = watch("app:mac2", 1);
    const own = watch("app:mac", 1);
    await Promise.all([other.ready, own.ready]);
    const change = mac.set("main", "pane/cloud:login1#1/frame", 7, "mac person");
    expect(await ask({ route: "link", method: "push", peer: "app:mac", ws: "main", changes: [change] })).toMatchObject({ took: 1 });
    expect((await other.seen)[0]).toMatchObject({ field: "pane/cloud:login1#1/frame", value: 7 });
    // Its own change is not sent back to the peer that made it; the next change made here is.
    await ask({ route: "app", method: "view.set", params: { pane: "cloud:login1#1", frame: 2 } });
    expect((await own.seen)[0]).toMatchObject({ value: 2 });
    expect(await ask({ route: "link", method: "push", peer: "app:mac", ws: "main", changes: [change] })).toMatchObject({ took: 0 });
    const sessions = await ask({ route: "sessions" });
    expect(sessions.linked).toEqual([expect.objectContaining({ peer: "app:mac", host: "mac" })]);
  });

  it("reads only the files of its own tabs, in pieces, with their hash", async () => {
    const path = join(root, "a.cif");
    expect(await ask({ route: "file", method: "read", path })).toMatchObject({ ok: false });
    await ask({ route: "app", method: "tab.open", params: { path } });
    const read = await ask({ route: "file", method: "read", path, offset: 5, length: 4 });
    expect(Buffer.from(read.data as string, "base64").toString()).toBe("a\n_c");
    const stat = await ask({ route: "file", method: "stat", path });
    expect(stat.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await ask({ route: "file", method: "read", path: "/etc/passwd" })).toMatchObject({ ok: false });
  });

  it("keeps the Workspace across a restart", async () => {
    const opened = await ask({ route: "app", method: "tab.open", params: { path: join(root, "a.cif") } });
    service.stop();
    expect(existsSync(service.descriptor)).toBe(false);
    service = new CloudService({ dir: join(root, "agent"), state: join(root, "state.json"), host: "login1" });
    await service.start();
    const state = await ask({ route: "app", method: "app.state" });
    expect((state.tabs as { pane: string }[]).map((tab) => tab.pane)).toEqual([opened.pane]);
    expect(await ask({ route: "app", method: "tab.open", params: { path: join(root, "a.cif") } })).toMatchObject({ pane: "cloud:login1#2" });
  });

  it("picks atoms with view.show, passes the pick to a linked peer, and refuses a pick without sites", async () => {
    const opened = await ask({ route: "app", method: "tab.open", params: { path: join(root, "a.cif") } });
    await ask({ route: "link", method: "hello", peer: "app:mac", kind: "app", host: "mac", ws: "main", changes: [] });
    const mac = watch("app:mac", 1, "/selection");
    await mac.ready;
    const shown = await ask({ route: "app", method: "view.show", params: { pane: opened.pane, picked: [{ site: 4 }, { site: 2, image: [1, 0, 0] }] } });
    expect(shown).toMatchObject({ ok: true, picked: 2 });
    const picked = [{ site: 4, image: [0, 0, 0] }, { site: 2, image: [1, 0, 0] }];
    expect((await mac.seen)[0]).toMatchObject({ field: `pane/${opened.pane}/selection`, value: picked });
    expect(await ask({ route: "app", method: "view.state", params: { pane: opened.pane } })).toMatchObject({ selection: picked });
    expect(await ask({ route: "app", method: "selection.get", params: { pane: opened.pane } })).toMatchObject({ selections: picked });
    for (const bad of [undefined, [{ atom: 1 }], [{ site: 1.5 }], "4"]) {
      expect(await ask({ route: "app", method: "view.show", params: { pane: opened.pane, picked: bad } })).toMatchObject({ ok: false });
    }
  });

  it("opens a notebook's served view as a tab, and reads only that view's data on its loopback for a peer", async () => {
    const scene = { title: "band", scene: { sites: [] } };
    const server = createServer((request, response) => {
      response.writeHead(request.url === "/cavitas-0a1b2c3d4e/data" ? 200 : 404, { "content-type": "application/json" });
      response.end(JSON.stringify(scene));
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/cavitas-0a1b2c3d4e/`;
    try {
      expect(await ask({ route: "http", url, path: "data" })).toMatchObject({ ok: false });
      const opened = await ask({ route: "app", method: "tab.open", params: { path: url } });
      expect(opened).toMatchObject({ ok: true });
      const state = await ask({ route: "app", method: "app.state" });
      expect(state.tabs).toEqual([expect.objectContaining({ pane: opened.pane, title: "cavitas-0a1b2c3d4e" })]);
      const read = await ask({ route: "http", url, path: "data" });
      expect(JSON.parse(Buffer.from(read.body as string, "base64").toString())).toEqual(scene);
      expect(await ask({ route: "http", url, path: "export" })).toMatchObject({ ok: false });
      for (const bad of ["http://example.org:80/cavitas-0a1b2c3d4e/", `${url}data`, "http://127.0.0.1:1/cavitas-ZZZZZZZZZZ/"]) {
        expect(await ask({ route: "app", method: "tab.open", params: { url: bad } })).toMatchObject({ ok: false });
      }
    } finally {
      await new Promise((done) => server.close(done));
    }
    expect(await ask({ route: "http", url, path: "data" })).toMatchObject({ ok: false, error: expect.stringContaining("did not answer") });
  });

  it("pulls a Mac's own file when a cloud agent asks, keeps it by its hash, and refuses what was not asked", async () => {
    const macFile = Buffer.from("data_mac\n_cell_length_a 12\n");
    const hash = createHash("sha256").update(macFile).digest("hex");
    const own = new Replica("app:mac");
    await ask({ route: "link", method: "hello", peer: "app:mac", kind: "app", host: "mac", ws: "main", changes: [] });
    const tab = "app:mac#1";
    const record = { source: { kind: "file", peer: "app:mac", host: "mac", path: "/Users/me/mac.cif" }, title: "mac.cif" };
    await ask({ route: "link", method: "push", peer: "app:mac", ws: "main", changes: [own.set("main", `tab/${tab}`, record)] });

    expect(await ask({ route: "app", method: "tab.pull", params: { pane: tab } })).toMatchObject({ ok: false, error: expect.stringContaining("not linked now") });
    expect(await ask({ route: "file", method: "put", ws: "main", tab, peer: "app:mac", hash, size: 1, offset: 0, data: "" })).toMatchObject({ ok: false });

    const piece = (offset: number, bytes: Buffer) => ({ route: "file", method: "put", ws: "main", tab, peer: "app:mac",
      name: "mac.cif", hash, size: macFile.length, offset, data: bytes.toString("base64") });
    const linked = mac("app:mac", (asked) => {
      expect(asked).toMatchObject({ ws: "main", tab, path: "/Users/me/mac.cif" });
      void ask(piece(0, macFile.subarray(0, 10))).then(() => ask(piece(10, macFile.subarray(10))));
    });
    await linked.ready;
    const pulled = await ask({ route: "app", method: "tab.pull", params: { pane: tab } });
    expect(pulled).toMatchObject({ ok: true, hash, path: join(root, "pulled", hash, "mac.cif") });
    expect(readFileSync(pulled.path as string)).toEqual(macFile);
    expect(service.replica.tabs("main").get(tab)?.copy).toEqual({ path: pulled.path, hash });
    expect(await ask({ route: "app", method: "tab.pull", params: { pane: tab } })).toMatchObject({ ok: true, path: pulled.path });
    linked.stop();

    expect(await ask({ route: "app", method: "tab.pull", params: { pane: "nope" } })).toMatchObject({ ok: false });
  });

  it("answers a pull with the Mac's refusal, and drops a file that does not match its hash", async () => {
    const own = new Replica("app:mac");
    await ask({ route: "link", method: "hello", peer: "app:mac", kind: "app", host: "mac", ws: "main", changes: [] });
    const record = (path: string) => ({ source: { kind: "file", peer: "app:mac", host: "mac", path }, title: "x" });
    await ask({ route: "link", method: "push", peer: "app:mac", ws: "main", changes: [own.set("main", "tab/app:mac#1", record("/a")), own.set("main", "tab/app:mac#2", record("/b"))] });
    const linked = mac("app:mac", (asked) => {
      const reply = { route: "file", method: "put", ws: "main", tab: asked.tab, peer: "app:mac" };
      if (asked.tab === "app:mac#1") void ask({ ...reply, failed: "/a is not the file of a tab this Mac opened" });
      else void ask({ ...reply, name: "b", hash: "0".repeat(64), size: 3, offset: 0, data: Buffer.from("abc").toString("base64") });
    });
    await linked.ready;
    expect(await ask({ route: "app", method: "tab.pull", params: { pane: "app:mac#1" } })).toMatchObject({ ok: false, error: expect.stringContaining("not the file of a tab") });
    expect(await ask({ route: "app", method: "tab.pull", params: { pane: "app:mac#2" } })).toMatchObject({ ok: false, error: expect.stringContaining("did not match its hash") });
    expect(existsSync(join(root, "pulled", "0".repeat(64), "b"))).toBe(false);
    linked.stop();
  });
});

