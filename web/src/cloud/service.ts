/**
 * Cloud cavitas: the Workspace service that runs in the background on a login node (`spec/desktop/cloud-link.md`).
 *
 * It holds one or more Workspaces as replicas (`link/replica.ts`), answers the agent channel's Workspace messages on
 * them (`link/ops.ts`), and is linked by Mac apps (and other services) over a socket the account alone can open. It
 * keeps the state and reads files; it never draws and never computes anything heavy, since the login node is shared.
 *
 * The socket speaks the app's own protocol (`rust/cavitas-agent`): one JSON line a request, carrying the descriptor's
 * secret and a `route`, and one line a reply; `events` replies with a line per change until the client hangs up.
 *
 *   app      {method, params}           the Workspace messages, as the Mac app answers them
 *   link     {method: hello|push, ...}  a peer joining a Workspace, and the changes it makes
 *   events   {ws?, peer?}               every change applied here, as it is applied
 *   file     {method: stat|read, ...}   a tab's file, for the peer that is to draw it
 *            {method: put, ...}         a piece of a Mac's file the cloud asked for with tab.pull
 *   http     {url, path: "data"}        a served view's scene, read on the loopback here for the peer that draws it
 *   sessions {}                         what this service holds and who is linked to it
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, chmodSync, openSync, readSync, closeSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { homedir, hostname } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { Refusal, WorkspaceOps } from "../link/ops";
import { FIELD, Replica, servedView, type Change, type Source, type TabRecord } from "../link/replica";
import { JobQueue, type Job, type RunnerConfig, type Runner } from "./jobs";

/** The Workspace a call names none of. */
export const DEFAULT_WORKSPACE = "main";
/** The most bytes one `file.read` answers with; a peer reads a large file in pieces. */
export const READ_LIMIT = 4 * 1024 * 1024;
/** How long `tab.pull` waits for the Mac to send the file before it answers that the file is still coming. */
export const PULL_WITHIN_MS = 10 * 60 * 1000;

export interface ServiceOptions {
  dir?: string;
  state?: string;
  host?: string;
  /** Where the files pulled from a Mac are kept, each in a folder named by its hash. */
  pulled?: string;
  /** Where jobs and results are kept, the runners' settings and the runners themselves (tests). */
  jobs?: { root?: string; config?: RunnerConfig; runners?: Map<string, Runner> };
}

interface Peer {
  peer: string;
  kind: string;
  host: string;
  workspaces: string[];
  linked: string;
  heard: string;
}

const short = (name: string) => name.split(".")[0];
const now = () => new Date().toISOString();

export function agentDir(): string {
  return process.env.CAVITAS_AGENT_DIR ?? join(homedir(), ".cache", "cavitas", "agent");
}

export class CloudService {
  readonly host: string;
  readonly peer: string;
  readonly dir: string;
  readonly socket: string;
  readonly descriptor: string;
  readonly secret = randomBytes(24).toString("hex");
  readonly replica: Replica;
  readonly jobs: JobQueue;
  readonly started = now();
  private readonly statePath: string;
  private readonly peers = new Map<string, Peer>();
  readonly pulledDir: string;
  /** The pulls asked of a Mac and not yet landed, by workspace and tab: what to do when the file is here. */
  private readonly pulls = new Map<string, { peer: string; landed: (copy: { path: string; hash: string }) => void; failed: (why: string) => void }>();
  private readonly watchers = new Set<{ socket: Socket; ws?: string; peer?: string }>();
  private saving: NodeJS.Timeout | null = null;
  private server = createServer((connection) => this.serve(connection));

  constructor(options: ServiceOptions = {}) {
    this.host = short(options.host ?? hostname());
    this.peer = `cloud:${this.host}`;
    this.dir = options.dir ?? agentDir();
    this.socket = join(this.dir, `cloud-${this.host}.sock`);
    this.descriptor = join(this.dir, `${this.host}-cloud.json`);
    this.statePath = options.state ?? join(homedir(), ".cache", "cavitas", "cloud", `${this.host}.json`);
    this.pulledDir = options.pulled ?? join(homedir(), ".cache", "cavitas", "cloud", "pulled");
    this.replica = new Replica(this.peer);
    this.load();
    this.jobs = new JobQueue({
      ...options.jobs,
      hash: hashFile,
      changed: (job) => this.jobChanged(job),
    });
  }

  /** Listen, and say so in the descriptor folder. Refuses when another service of this host is already running. */
  async start(): Promise<void> {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const running = this.running();
    if (running) throw new Error(`cloud cavitas is already running on ${this.host} (pid ${running}); \`cavitas sessions\` lists it`);
    rmSync(this.socket, { force: true });
    await new Promise<void>((done, fail) => this.server.once("error", fail).listen(this.socket, done));
    chmodSync(this.socket, 0o600);
    const record = { kind: "cloud", host: this.host, pid: process.pid, socket: this.socket, secret: this.secret,
      peer: this.peer, started: now() };
    const partial = `${this.descriptor}.partial`;
    writeFileSync(partial, JSON.stringify(record), { mode: 0o600 });
    renameSync(partial, this.descriptor);
    // Jobs queued when the backend last stopped start again.
    this.jobs.pump();
  }

  stop(): void {
    this.jobs.stop();
    this.save(true);
    for (const watcher of this.watchers) watcher.socket.destroy();
    this.server.close();
    rmSync(this.descriptor, { force: true });
    rmSync(this.socket, { force: true });
  }

  /** The pid of a live service of this host, or null. */
  private running(): number | null {
    if (!existsSync(this.descriptor)) return null;
    try {
      const pid = Number(JSON.parse(readFileSync(this.descriptor, "utf8")).pid);
      if (pid && pid !== process.pid) {
        process.kill(pid, 0);
        return pid;
      }
    } catch {
      // No such process, or an unreadable record: a stale one, taken over.
    }
    return null;
  }

  // ---- state on disk ------------------------------------------------------------------------------------------

  private load(): void {
    if (!existsSync(this.statePath)) return;
    const saved = JSON.parse(readFileSync(this.statePath, "utf8")) as { changes?: Change[] };
    for (const change of saved.changes ?? []) this.replica.apply(change);
    for (const ws of this.replica.workspaces()) this.replica.resume(ws);
  }

  private save(once = false): void {
    if (this.saving) clearTimeout(this.saving);
    const write = () => {
      this.saving = null;
      mkdirSync(join(this.statePath, ".."), { recursive: true, mode: 0o700 });
      const changes = this.replica.workspaces().flatMap((ws) => this.replica.changes(ws));
      writeFileSync(`${this.statePath}.partial`, JSON.stringify({ peer: this.peer, changes }), { mode: 0o600 });
      renameSync(`${this.statePath}.partial`, this.statePath);
    };
    if (once) write();
    else this.saving = setTimeout(write, 200);
  }

  // ---- changes ------------------------------------------------------------------------------------------------

  /** Changes made here or taken from a link: kept, saved, and sent to every watcher but the peer they came from. */
  private publish(changes: Change[], from?: string): void {
    if (changes.length === 0) return;
    this.save();
    for (const watcher of this.watchers) {
      if (watcher.peer !== undefined && watcher.peer === from) continue;
      for (const change of changes) {
        if (watcher.ws !== undefined && watcher.ws !== change.ws) continue;
        watcher.socket.write(`${JSON.stringify({ event: "change", change })}\n`);
      }
    }
  }

  // ---- the socket ---------------------------------------------------------------------------------------------

  private allowed(secret: unknown): boolean {
    if (typeof secret !== "string") return false;
    const given = Buffer.from(secret);
    const held = Buffer.from(this.secret);
    return given.length === held.length && timingSafeEqual(given, held);
  }

  private serve(connection: Socket): void {
    let buffered = "";
    connection.setEncoding("utf8");
    connection.on("error", () => connection.destroy());
    connection.on("data", (chunk: string) => {
      buffered += chunk;
      let end: number;
      while ((end = buffered.indexOf("\n")) >= 0) {
        const line = buffered.slice(0, end).trim();
        buffered = buffered.slice(end + 1);
        if (line) void this.request(connection, line);
      }
    });
  }

  private async request(connection: Socket, line: string): Promise<void> {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(line) as Record<string, unknown>;
    } catch {
      connection.write(`${JSON.stringify(refused("the request was not a line of JSON", "cavitas manual"))}\n`);
      return;
    }
    if (!this.allowed(body.secret)) {
      connection.write(`${JSON.stringify(refused("the request carried no secret, or the wrong one", "read it from the service's descriptor in $CAVITAS_AGENT_DIR"))}\n`);
      return;
    }
    if (body.route === "events") {
      const watcher = { socket: connection, ws: body.ws as string | undefined, peer: body.peer as string | undefined };
      this.watchers.add(watcher);
      connection.on("close", () => this.watchers.delete(watcher));
      connection.write(`${JSON.stringify({ ok: true, event: "watching", peer: this.peer })}\n`);
      return;
    }
    const answer = await this.answer(body);
    if (!connection.destroyed) connection.write(`${JSON.stringify(answer)}\n`);
  }

  /** One request's answer, a refusal included. Exposed so a test can drive the service without a socket. */
  async answer(body: Record<string, unknown>): Promise<unknown> {
    return this.route(body).catch((failure: unknown) =>
      failure instanceof Refusal ? refused(failure.missing, failure.fix) : refused(String((failure as Error)?.message ?? failure), "cavitas manual"));
  }

  private async route(body: Record<string, unknown>): Promise<unknown> {
    switch (body.route) {
      case "app": return this.app(String(body.method ?? ""), (body.params as Record<string, unknown>) ?? {});
      case "link": return this.link(String(body.method ?? ""), body);
      case "file": return body.method === "put" ? this.put(body) : this.file(String(body.method ?? ""), body);
      case "http": return this.http(body);
      case "sessions": return this.sessions();
      case "job": return this.job(String(body.method ?? ""), (body.params as Record<string, unknown>) ?? {});
      default: return refused(`the cloud service has no route ${String(body.route)}`, "routes: app, link, events, file, http, sessions, job");
    }
  }

  // ---- app: the Workspace messages ----------------------------------------------------------------------------

  private ops(params: Record<string, unknown>): WorkspaceOps {
    const ws = typeof params.workspace === "string" ? params.workspace : DEFAULT_WORKSPACE;
    const by = typeof params.by === "string" ? params.by : `cloud ${process.env.USER ?? "agent"}`;
    return new WorkspaceOps(this.replica, ws, by);
  }

  private async app(method: string, params: Record<string, unknown>): Promise<unknown> {
    const ops = this.ops(params);
    const done = (changes: Change[], result: Record<string, unknown>) => {
      this.publish(changes);
      return { ok: true, ...result };
    };
    switch (method) {
      case "app.state": return { ok: true, ...ops.state() };
      case "tab.open": {
        const address = params.url ?? (typeof params.path === "string" && /^https?:\/\//.test(params.path) ? params.path : undefined);
        const source = address !== undefined ? this.viewSource(address) : this.fileSource(params.path);
        const title = source.kind === "file" ? basename(source.path) : servedView(source.url)!;
        const opened = ops.open(source, title, { group: params.group as string | undefined, split: params.split as "right" | "down" | undefined });
        void this.hashLater(ops.ws, opened.pane);
        return done(opened.changes, { pane: opened.pane });
      }
      case "tab.close": return done(ops.close(params.pane), { closed: params.pane });
      case "tab.focus": return done(ops.focus(params.pane), { focused: params.pane });
      case "group.split": {
        const split = ops.split(params.pane, params.direction);
        return done(split.changes, { pane: split.pane, ...ops.state() });
      }
      case "group.set": {
        const changes = ops.setGroup(params);
        const state = ops.state();
        return done(changes, { distribution: state.distribution, link: state.link });
      }
      case "view.set": return done(ops.view(params.pane, params), ops.viewState(params.pane));
      case "view.state": return { ok: true, ...ops.viewState(params.pane) };
      case "selection.get": return { ok: true, pane: params.pane, selections: ops.viewState(params.pane).selection ?? [] };
      case "tab.pull": return this.pull(ops.ws, params.pane);
      case "view.show": {
        const picked = params.picked;
        if (!Array.isArray(picked) || !picked.every((atom) => Number.isInteger((atom as { site?: unknown })?.site)))
          return refused("view.show takes picked: [{site, image}]", "cavitas select SITE[+i,j,k] ...");
        return done(ops.view(params.pane, { selection: picked.map((atom) => ({ site: (atom as { site: number }).site,
          image: (atom as { image?: number[] }).image ?? [0, 0, 0] })) }), { pane: params.pane, picked: picked.length });
      }
      default:
        return refused(`cloud cavitas carries out no ${method}; it keeps the Workspace and draws nothing`,
          "cavitas manual  # a picture or a measure is the Mac app's: link it, and ask it there");
    }
  }

  /** A file on this host, checked before it becomes a tab. */
  private fileSource(path: unknown): Source & { kind: "file"; path: string } {
    if (typeof path !== "string" || !path) throw new Refusal("tab.open needs a path", "cavitas open PATH");
    const absolute = isAbsolute(path) ? path : resolve(path);
    let size: number;
    try {
      const stat = statSync(absolute);
      if (!stat.isFile()) throw new Refusal(`${absolute} is not a file`, "cavitas open PATH");
      size = stat.size;
    } catch (failure) {
      if (failure instanceof Refusal) throw failure;
      throw new Refusal(`${this.host} has no file ${absolute}`, "cavitas open PATH  # a path on the cloud's host");
    }
    return { kind: "file", peer: this.peer, host: this.host, path: absolute, size };
  }

  /** A view served on this host's loopback by a notebook or script, checked before it becomes a tab. */
  private viewSource(url: unknown): Source & { kind: "linked" } {
    if (!servedView(url)) {
      throw new Refusal(`${String(url)} is not a served view's address, http://127.0.0.1:<port>/cavitas-<ten hex>/`,
        "view.open_link()  # in the notebook: it serves the view and gives its address");
    }
    return { kind: "linked", peer: this.peer, url: url as string };
  }

  /** Hash a tab's file in the background, then add the hash to its record, so peers can keep what they pulled. */
  private async hashLater(ws: string, tab: string): Promise<void> {
    const record = this.replica.get(ws, FIELD.tab(tab)) as TabRecord | null;
    if (!record || record.source.kind !== "file") return;
    const hash = await hashFile(record.source.path).catch(() => undefined);
    const still = this.replica.get(ws, FIELD.tab(tab)) as TabRecord | null;
    if (!hash || !still || still.source.kind !== "file") return;
    this.publish([this.replica.set(ws, FIELD.tab(tab), { ...still, source: { ...still.source, hash } }, "cloud service")]);
  }

  // ---- job: the queue ------------------------------------------------------------------------------------------

  private async job(method: string, params: Record<string, unknown>): Promise<unknown> {
    const by = typeof params.by === "string" ? params.by : `cloud ${process.env.USER ?? "agent"}`;
    switch (method) {
      case "submit": {
        let paths = Array.isArray(params.paths) ? (params.paths as unknown[]).map(String) : [];
        let tab: Job["tab"];
        if (typeof params.pane === "string") {
          const ws = typeof params.workspace === "string" ? params.workspace : DEFAULT_WORKSPACE;
          const record = this.replica.tabs(ws).get(params.pane);
          if (!record || record.source.kind !== "file" || record.source.peer !== this.peer)
            throw new Refusal(`tab ${params.pane} has no file on ${this.host} to search`, "cavitas job submit FILE --probe P");
          paths = [record.source.path];
          tab = { ws, pane: params.pane };
        }
        paths = paths.map((path) => this.fileSource(path).path);
        const job = await this.jobs.submit({ paths, params: params as never, priority: Number(params.priority ?? 0),
          runner: params.runner as string | undefined, retries: params.retries as number | undefined, by, tab });
        return { ok: true, job };
      }
      case "list": return { ok: true, jobs: this.jobs.list() };
      case "show": return { ok: true, job: this.jobs.show(params.id) };
      case "cancel": return { ok: true, job: this.jobs.cancel(params.id) };
      default: return refused(`job is submit, list, show or cancel, not ${method}`, "cavitas job list");
    }
  }

  /** A job's state, to every watcher; a finished search asked for a tab becomes that tab's cavities everywhere. */
  private jobChanged(job: Job): void {
    for (const watcher of this.watchers) watcher.socket.write(`${JSON.stringify({ event: "job", job })}\n`);
    if (job.state === "done" && job.tab && this.replica.tabs(job.tab.ws).has(job.tab.pane)) {
      this.publish([this.replica.set(job.tab.ws, `pane/${job.tab.pane}/cavities`, { job: job.id, key: job.key, params: job.params }, `job ${job.id}`)]);
    }
  }

  // ---- link: peers joining and changing a Workspace -----------------------------------------------------------

  private link(method: string, body: Record<string, unknown>): unknown {
    const peer = typeof body.peer === "string" ? body.peer : "";
    if (!peer) return refused("a link names its peer", "cavitas link HOST");
    const ws = typeof body.ws === "string" ? body.ws : DEFAULT_WORKSPACE;
    const changes = Array.isArray(body.changes) ? (body.changes as Change[]) : [];
    const known = this.peers.get(peer);
    const record: Peer = {
      peer, kind: String(body.kind ?? known?.kind ?? "app"), host: String(body.host ?? known?.host ?? ""),
      workspaces: [...new Set([...(known?.workspaces ?? []), ws])], linked: known?.linked ?? now(), heard: now(),
    };
    this.peers.set(peer, record);
    const taken = changes.filter((change) => valid(change) && this.replica.apply(change));
    this.publish(taken, peer);
    if (method === "hello") return { ok: true, peer: this.peer, ws, changes: this.replica.changes(ws), took: taken.length };
    if (method === "push") return { ok: true, took: taken.length };
    if (method === "bye") {
      this.peers.delete(peer);
      return { ok: true };
    }
    return refused(`a link says hello, push or bye, not ${method}`, "cavitas link HOST");
  }

  // ---- file: a tab's bytes, for the peer that draws it -------------------------------------------------------

  /** Only the files of the Workspace's own tabs are read, so a linked peer cannot read anything else of the account. */
  private openedFile(path: unknown): string {
    for (const ws of this.replica.workspaces()) {
      for (const record of this.replica.tabs(ws).values()) {
        if (record.source.kind === "file" && record.source.peer === this.peer && record.source.path === path) return path;
      }
    }
    throw new Refusal(`${String(path)} is not a file of a tab here`, "cavitas open PATH  # opens it as a tab first");
  }

  private async file(method: string, body: Record<string, unknown>): Promise<unknown> {
    const path = this.openedFile(body.path);
    if (method === "stat") {
      const stat = statSync(path);
      return { ok: true, path, size: stat.size, modified: stat.mtimeMs, hash: await hashFile(path) };
    }
    if (method === "read") {
      const offset = Math.max(0, Number(body.offset ?? 0));
      const length = Math.min(READ_LIMIT, Math.max(0, Number(body.length ?? READ_LIMIT)));
      const bytes = Buffer.alloc(length);
      const handle = openSync(path, "r");
      try {
        const read = readSync(handle, bytes, 0, length, offset);
        return { ok: true, path, offset, length: read, data: bytes.subarray(0, read).toString("base64") };
      } finally {
        closeSync(handle);
      }
    }
    return refused(`file is stat or read, not ${method}`, "cavitas manual");
  }

  // ---- pulling a Mac's file -----------------------------------------------------------------------------------

  /**
   * A copy here of a file that a linked Mac opened from its own disk: the Mac is asked on its events stream, sends the
   * file in pieces (`file.put`), and the copy lands in a folder named by its hash and on the tab's record.
   */
  private async pull(ws: string, pane: unknown): Promise<unknown> {
    const record = this.replica.tabs(ws).get(String(pane));
    if (!record) throw new Refusal(`no tab is called ${String(pane)}`, "cavitas state");
    const source = record.source;
    if (source.kind !== "file" || source.peer === this.peer) {
      throw new Refusal(`${String(pane)} is not a Mac's file; it is here already`, "cavitas state  # each tab's source");
    }
    if (record.copy && existsSync(record.copy.path)) return { ok: true, pane, ...record.copy };
    const mac = [...this.watchers].find((watcher) => watcher.peer === source.peer);
    if (!mac) {
      throw new Refusal(`${source.peer}, which holds ${source.path}, is not linked now`,
        "cavitas link cluster  # on that Mac, then ask again");
    }
    const key = `${ws} ${String(pane)}`;
    const landed = new Promise<{ path: string; hash: string }>((landed, failed) => {
      this.pulls.set(key, { peer: source.peer, landed, failed: (why) => failed(new Refusal(why, "cavitas state  # is the Mac still linked?")) });
    });
    mac.socket.write(`${JSON.stringify({ event: "pull", ws, tab: pane, path: source.path })}\n`);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, failed) => {
      timer = setTimeout(() => failed(new Refusal(`${source.path} is still coming from ${source.peer}`,
        `cavitas call tab.pull '{"pane": "${String(pane)}"}'  # again, later`)), PULL_WITHIN_MS);
    });
    try {
      return { ok: true, pane, ...(await Promise.race([landed, late])) };
    } finally {
      clearTimeout(timer);
      this.pulls.delete(key);
    }
  }

  /** A piece of a file a Mac was asked for: written in order, and the whole checked against its hash before it lands. */
  private async put(body: Record<string, unknown>): Promise<unknown> {
    const ws = typeof body.ws === "string" ? body.ws : DEFAULT_WORKSPACE;
    const key = `${ws} ${String(body.tab)}`;
    const pending = this.pulls.get(key);
    if (!pending || pending.peer !== body.peer) {
      return refused(`nothing was asked of ${String(body.peer)} for ${String(body.tab)}`, "cavitas call tab.pull '{\"pane\": TAB}'  # on the cloud");
    }
    if (typeof body.failed === "string") {
      pending.failed(body.failed);
      return { ok: true };
    }
    const hash = String(body.hash ?? "");
    const size = Number(body.size);
    const offset = Number(body.offset);
    if (!/^[0-9a-f]{64}$/.test(hash) || !Number.isSafeInteger(size) || !Number.isSafeInteger(offset)) {
      return refused("a piece names its file's hash, size and offset", "the app sends them");
    }
    const name = basename(String(body.name ?? "file")).replace(/^\.+/, "") || "file";
    const dir = join(this.pulledDir, hash);
    const partial = join(dir, `.${name}.partial`);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const written = existsSync(partial) ? statSync(partial).size : 0;
    if (offset === 0) writeFileSync(partial, "", { mode: 0o600 });
    else if (offset !== written) return refused(`the piece at ${offset} came after ${written} bytes`, "send the pieces in order");
    const bytes = Buffer.from(String(body.data ?? ""), "base64");
    appendFileSync(partial, bytes);
    if (offset + bytes.length < size) return { ok: true, received: offset + bytes.length };
    const target = join(dir, name);
    if ((await hashFile(partial)) !== hash) {
      rmSync(partial, { force: true });
      pending.failed(`the file from ${pending.peer} did not match its hash`);
      return refused("the file did not match its hash", "the app sends it again");
    }
    renameSync(partial, target);
    const record = this.replica.tabs(ws).get(String(body.tab));
    if (record) this.publish([this.replica.set(ws, FIELD.tab(String(body.tab)), { ...record, copy: { path: target, hash } }, `cloud ${this.host}`)]);
    pending.landed({ path: target, hash });
    return { ok: true, received: size, path: target };
  }

  // ---- http: a served view's scene, for the peer that draws it --------------------------------------------------

  /** Only the `data` of a view that is a tab here, so a linked peer reaches nothing else on this host's loopback. */
  private async http(body: Record<string, unknown>): Promise<unknown> {
    const url = body.url;
    const ours = [...this.replica.workspaces()].some((ws) => [...this.replica.tabs(ws).values()]
      .some(({ source }) => source.kind === "linked" && source.peer === this.peer && source.url === url));
    if (!ours || body.path !== "data") {
      return refused(`${String(url)} is not a served view of a tab here, or ${String(body.path)} is not its data`,
        "cavitas open http://127.0.0.1:<port>/cavitas-<ten hex>/  # opens it as a tab first");
    }
    const answer = await fetch(`${url as string}data`, { cache: "no-store", signal: AbortSignal.timeout(30_000) }).catch(() => null);
    if (!answer?.ok) {
      return refused(`the view at ${url as string} did not answer; its notebook may have stopped serving it`,
        "view.open_link()  # in the notebook, then open the address it gives");
    }
    return { ok: true, url, type: answer.headers.get("content-type") ?? "", body: Buffer.from(await answer.arrayBuffer()).toString("base64") };
  }

  // ---- sessions -----------------------------------------------------------------------------------------------

  sessions(): unknown {
    const others: unknown[] = [];
    for (const name of existsSync(this.dir) ? readdirSync(this.dir) : []) {
      if (!name.endsWith(".json") || join(this.dir, name) === this.descriptor) continue;
      try {
        const record = JSON.parse(readFileSync(join(this.dir, name), "utf8")) as Record<string, unknown>;
        if (alive(Number(record.pid))) others.push({ kind: record.kind ?? "python", host: record.host, pid: record.pid, started: record.started });
      } catch {
        // A record being written, or a stale one: not a session.
      }
    }
    return {
      ok: true,
      peer: this.peer,
      host: this.host,
      workspaces: this.replica.workspaces().map((ws) => {
        const state = new WorkspaceOps(this.replica, ws).state();
        return { workspace: ws, tabs: state.tabs };
      }),
      started: this.started,
      jobs: this.jobs.list().reduce<Record<string, number>>((counts, job) => ({ ...counts, [job.state]: (counts[job.state] ?? 0) + 1 }), {}),
      linked: [...this.peers.values()],
      local: others,
    };
  }
}

function refused(missing: string, fix: string): { ok: false; error: string; fix: string } {
  return { ok: false, error: missing, fix };
}

function valid(change: Change): boolean {
  return typeof change?.ws === "string" && typeof change.field === "string" && typeof change.at?.t === "number"
    && typeof change.at.c === "number" && typeof change.at.peer === "string";
}

function alive(pid: number): boolean {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function hashFile(path: string): Promise<string> {
  return new Promise((done, fail) => {
    const hash = createHash("sha256");
    createReadStream(path).on("error", fail).on("data", (chunk) => hash.update(chunk)).on("end", () => done(hash.digest("hex")));
  });
}

/** `node cavitas-cloud.mjs`: run until stopped, and take the descriptor away on the way out. */
export async function main(): Promise<void> {
  const service = new CloudService();
  try {
    await service.start();
  } catch (failure) {
    console.error(`cavitas cloud: ${(failure as Error).message}`);
    process.exit(1);
  }
  console.log(JSON.stringify({ ok: true, peer: service.peer, socket: service.socket, pid: process.pid }));
  const quit = () => {
    service.stop();
    process.exit(0);
  };
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
  process.on("SIGHUP", quit);
}
