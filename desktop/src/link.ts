/**
 * The app's side of the cloud link (`spec/desktop/cloud-link.md`): this window's Workspace and a cloud's, kept one.
 *
 * The app holds a replica of the cloud's Workspace (`link/replica.ts`). What changes here (a tab opened or closed,
 * the strip, a split, the frame mode and links, a tab's frame and camera) is set on the replica and pushed to the
 * cloud; what the cloud sends (an agent's change there, or another Mac's) is applied to the replica and then to this
 * Workspace. A cloud tab's file is pulled into the cache, named by its hash, and opened by the app's own readers.
 * A file opened from this Mac stays here: its tab is in the shared Workspace, so the cloud sees it.
 *
 * Newest change wins, field by field, so the order the two sides hear of each other's changes does not matter.
 */
import {
  FIELD, Replica, TRAVELLING_KEYS, reconnectDelay, checkSettings, pythonName, settingByName, type Change, type Settings, type TabRecord, type WorkspaceHandle,
  type WorkspaceModel,
} from "@cavitas/studio";
import { invoke, tauri } from "./bridge";

const WS = "main";
/** How a cloud's served view is named to the Workspace host here: the prefix, the host, then the view's address. */
const CLOUD_VIEW = "cloud-view:";
/** The scenes of cloud views read over a link, by the name `bring` opened them under. */
const cloudViews = new Map<string, { title?: string; scene: unknown }>();

/** Where each file this app opened is on this Mac, by the id the app gave it: what a tab's record names. */
export const openedPaths = new Map<string, string>();

/** The scene of a cloud view this side read over a link, for the Workspace host's `open`; undefined for any other path. */
export function cloudView(path: string): { title?: string; scene: unknown } | undefined {
  return path.startsWith(CLOUD_VIEW) ? cloudViews.get(path) : undefined;
}
/** How often a tab's frame and camera are read for changes: a drag reaches the cloud at this rate, and where it ended. */
const READ_EVERY_MS = 250;
/** Changes made here go to the cloud in one push this often. */
const PUSH_EVERY_MS = 100;

interface Connected {
  host: string;
  remote: { peer: string; host: string };
}

type Model = WorkspaceModel;

/**
 * The settings that cross the link (the settings component's answer, `settings/schema.ts`): each a field of the tab
 * under its Python name, the name an agent on either side sets it by. The machine's own (appearance, window, drawing
 * backend, density) never leave it.
 */
const TRAVELLING = TRAVELLING_KEYS.map((key) => [key, pythonName(key)] as const);
const BROWSER_KEY = new Map(TRAVELLING.map(([key, python]) => [python, key]));
interface Snapshot { frame: number; camera: unknown; settings: Settings }
/** What a cloud agent asked this Mac for: a file one of this Mac's tabs shows. */
interface Asked { ws?: string; tab?: string; path?: string }

const json = (value: unknown) => JSON.stringify(value);
const near = (a: unknown, b: unknown) => json(roundAll(a)) === json(roundAll(b));
function roundAll(value: unknown): unknown {
  if (typeof value === "number") return Math.round(value * 1e5) / 1e5;
  if (Array.isArray(value)) return value.map(roundAll);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, roundAll(v)]));
  return value;
}

/** Every tab name in a model, changed by `rename`; tabs it does not know are left as they are. */
function renamed(model: Model, rename: (tab: string) => string | undefined): Model | null {
  let whole = true;
  const name = (tab: string) => {
    const next = rename(tab);
    if (next === undefined) whole = false;
    return next ?? tab;
  };
  const groups = model.groups.map((group) => ({ ...group, tabs: group.tabs.map(name), active: group.active === null ? null : name(group.active) }));
  return whole ? { ...model, groups } : null;
}

export class CloudLink {
  readonly replica: Replica;
  private readonly paneOf = new Map<string, string>();
  private readonly tabOf = new Map<string, string>();
  private readonly pulling = new Set<string>();
  /** Where each pulled file was pulled from: a tab of it opened here (a split's copy) is the cloud's file, not this Mac's. */
  private readonly pulled = new Map<string, TabRecord["source"]>();
  /** Each tab's settings as it opened here: a setting still at these is not sent until someone changes it. */
  private readonly defaults = new Map<string, Settings>();
  private outgoing: Change[] = [];
  private opening = 0;
  private settling = false;
  private timers: number[] = [];
  private stopListening: (() => void) | null = null;
  private stopChanges: (() => void) | null = null;
  up = false;
  private stopped = false;
  private reconnecting = false;
  /** The latest changes across this link, newest first, for the Cloud app. */
  readonly recent: { field: string; by?: string; at: number; here: boolean }[] = [];
  /** Hear when the link goes up or down or a change crosses it. */
  readonly listeners = new Set<() => void>();

  private note(change: Change, here: boolean): void {
    this.recent.unshift({ field: change.field, by: change.by, at: Date.now(), here });
    this.recent.length = Math.min(this.recent.length, 50);
    for (const listener of this.listeners) listener();
  }

  private constructor(readonly workspace: WorkspaceHandle, readonly host: string, readonly peer: string, readonly remote: Connected["remote"]) {
    this.replica = new Replica(peer);
  }

  /** Link this window to `host`'s cloud cavitas and make the two Workspaces one. */
  static async connect(workspace: WorkspaceHandle, host: string): Promise<CloudLink> {
    const peer = `app:${await invoke<string>("link_peer")}`;
    const connected = await invoke<Connected>("link_connect", { host, peer });
    const link = new CloudLink(workspace, host, peer, connected.remote);
    await link.start();
    return link;
  }

  private by(): string {
    return `mac ${this.peer.split(":")[1] ?? ""}`.trim();
  }

  private async call(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    return invoke<Record<string, unknown>>("link_call", { host: this.host, body });
  }

  private async start(): Promise<void> {
    this.stopListening = await tauri.event.listen<{ host: string; event: { event: string; change?: Change } & Asked }>("cloud-link-event", ({ payload }) => {
      if (payload.host !== this.host) return;
      if (payload.event.event === "change" && payload.event.change) {
        if (this.replica.apply(payload.event.change)) {
          this.note(payload.event.change, false);
          void this.settle();
        }
      } else if (payload.event.event === "pull") {
        void this.give(payload.event);
      } else if (payload.event.event === "down") {
        this.up = false;
        for (const listener of this.listeners) listener();
        void this.reconnect();
      }
    });
    // What is open here joins the shared Workspace before the hello, so the cloud hears of it in the same breath.
    this.readLocal();
    const hello = await this.call({ route: "link", method: "hello", peer: this.peer, kind: "app", host: this.peer.split(":")[1], ws: WS, changes: this.drain() });
    for (const change of (hello.changes as Change[] | undefined) ?? []) this.replica.apply(change);
    this.up = true;
    this.stopChanges = this.workspace.on("change", () => { if (!this.settling && this.opening === 0) this.readLocal(); });
    this.timers.push(window.setInterval(() => this.readPanes(), READ_EVERY_MS));
    this.timers.push(window.setInterval(() => void this.push(), PUSH_EVERY_MS));
    await this.settle();
  }

  /**
   * The link dropped (the network, a sleep, the cloud restarting with a new secret): take the forward down and make
   * it again, sooner at first and then every half minute, until it is back or the link is ended. Back, this side
   * says everything it holds, and newest change wins settles what either side changed while apart.
   */
  private async reconnect(): Promise<void> {
    if (this.reconnecting || this.stopped) return;
    this.reconnecting = true;
    try {
      for (let attempt = 0; !this.stopped && !this.up; attempt += 1) {
        await new Promise((done) => setTimeout(done, reconnectDelay(attempt)));
        if (this.stopped) break;
        try {
          await invoke("link_disconnect", { host: this.host });
          await invoke("link_connect", { host: this.host, peer: this.peer });
          this.drain();
          const hello = await this.call({ route: "link", method: "hello", peer: this.peer, kind: "app", host: this.peer.split(":")[1], ws: WS,
            changes: this.replica.changes(WS) });
          for (const change of (hello.changes as Change[] | undefined) ?? []) {
            if (this.replica.apply(change)) this.note(change, false);
          }
          this.up = true;
          for (const listener of this.listeners) listener();
          await this.settle();
        } catch {
          // Not back yet: the next attempt waits longer.
        }
      }
    } finally {
      this.reconnecting = false;
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers) clearInterval(timer);
    this.stopListening?.();
    this.stopChanges?.();
    await this.push();
    await this.call({ route: "link", method: "bye", peer: this.peer, ws: WS }).catch(() => undefined);
    await invoke("link_disconnect", { host: this.host });
    this.up = false;
  }

  private set(field: string, value: unknown): void {
    const change = this.replica.set(WS, field, value, this.by());
    this.outgoing.push(change);
    if (this.up) this.note(change, true);
  }

  private drain(): Change[] {
    const changes = this.outgoing;
    this.outgoing = [];
    return changes;
  }

  /** One push at a time: what changes while one is on its way waits for the next, so a slow link never queues them. */
  private pushing = false;

  private async push(): Promise<void> {
    if (this.pushing || !this.outgoing.length || !this.up) return;
    this.pushing = true;
    const changes = this.drain();
    try {
      await this.call({ route: "link", method: "push", peer: this.peer, ws: WS, changes });
    } catch {
      // The link is down: the changes stay on the replica, and the hello that comes back sends them.
      this.outgoing.unshift(...changes);
    } finally {
      this.pushing = false;
    }
  }

  // ---- here → the shared Workspace ----------------------------------------------------------------------------

  /** Tabs opened or closed here, the strip, the frame mode and links. */
  private readLocal(): void {
    const state = this.workspace.state();
    for (const tab of state.tabs) {
      if (this.tabOf.has(tab.pane)) continue;
      // A file of this Mac stays here, and its tab is in the shared Workspace for the cloud to see; a file pulled from
      // the cloud (a split's copy of a cloud tab) is the cloud's file.
      const id = this.replica.newTab();
      const source = this.pulled.get(tab.id) ?? { kind: "file" as const, peer: this.peer, host: this.peer.split(":")[1] ?? "mac", path: openedPaths.get(tab.id) ?? tab.id };
      const record: TabRecord = { source, title: tab.title };
      this.map(id, tab.pane);
      this.set(FIELD.tab(id), record);
    }
    for (const [pane, tab] of [...this.tabOf]) {
      if (state.tabs.some((open) => open.pane === pane)) continue;
      this.unmap(tab);
      this.set(FIELD.tab(tab), null);
    }
    const shared = renamed(this.workspace.model(), (pane) => this.tabOf.get(pane));
    if (shared && !near(shared, this.replica.get(WS, FIELD.layout))) this.set(FIELD.layout, shared);
    if (state.distribution !== (this.replica.get(WS, FIELD.distribution) ?? "leading")) this.set(FIELD.distribution, state.distribution);
    const link = this.replica.get(WS, FIELD.link);
    if (link !== null ? !near(state.link, link) : !Object.values(state.link).every(Boolean)) this.set(FIELD.link, state.link);
  }

  /** Each tab's frame and camera, read at a steady rate: a drag reaches the cloud as it goes and where it ended. */
  private readPanes(): void {
    if (this.settling) return;
    for (const [pane, tab] of this.tabOf) {
      let snapshot: Snapshot;
      try {
        snapshot = this.workspace.pane(pane).snapshot() as unknown as Snapshot;
      } catch {
        continue;
      }
      // A travelling setting changed here becomes its field; one never set on either side and still at its default
      // is not sent, so a link does not open by sending every setting of every tab.
      for (const [key, python] of TRAVELLING) {
        const field = FIELD.setting(tab, python);
        const value = snapshot.settings[key];
        const held = this.replica.stamped(WS, field);
        if (held ? !near(value, held.value) : !near(value, this.defaults.get(pane)?.[key])) this.set(field, value);
      }
      if (snapshot.frame !== ((this.replica.get(WS, FIELD.frame(tab)) as number | null) ?? 0)) this.set(FIELD.frame(tab), snapshot.frame);
      // The atoms picked here, as sites and cell images: the same file is the same sites on every side.
      const picked = this.picked(pane);
      if (picked && !near(picked, this.replica.get(WS, FIELD.selection(tab)) ?? [])) this.set(FIELD.selection(tab), picked);
      const camera = this.replica.get(WS, FIELD.camera(tab));
      if (camera === null ? false : !near(snapshot.camera, camera)) this.set(FIELD.camera(tab), snapshot.camera);
      else if (camera === null) this.set(FIELD.camera(tab), snapshot.camera);
    }
  }

  // ---- the shared Workspace → here ----------------------------------------------------------------------------

  private map(tab: string, pane: string): void {
    this.paneOf.set(tab, pane);
    this.tabOf.set(pane, tab);
    try {
      this.defaults.set(pane, (this.workspace.pane(pane).snapshot() as unknown as Snapshot).settings);
    } catch {
      // A pane not yet made: its settings are its file's own, and the first reading takes them.
    }
  }

  private unmap(tab: string): void {
    const pane = this.paneOf.get(tab);
    this.paneOf.delete(tab);
    if (pane !== undefined) this.tabOf.delete(pane);
  }

  /** Bring this Workspace to the shared one: open what is missing, close what went, take the strip, the frames. */
  private async settle(): Promise<void> {
    if (this.settling) return;
    this.settling = true;
    try {
      const tabs = this.replica.tabs(WS);
      await Promise.all([...tabs].filter(([tab]) => !this.paneOf.has(tab) && !this.pulling.has(tab)).map(([tab, record]) => this.bring(tab, record)));
      for (const [tab, pane] of [...this.paneOf]) {
        if (tabs.has(tab)) continue;
        this.unmap(tab);
        this.workspace.close(pane);
      }
      const shared = this.replica.get(WS, FIELD.layout) as Model | null;
      const here = shared && renamed(shared, (tab) => this.paneOf.get(tab));
      if (here && !near(here, this.workspace.model())) this.workspace.adopt(here);
      const distribution = this.replica.get(WS, FIELD.distribution) as "leading" | "normalize" | null;
      const link = this.replica.get(WS, FIELD.link) as Record<string, boolean> | null;
      const state = this.workspace.state();
      if ((distribution && distribution !== state.distribution) || (link && !near(link, state.link))) {
        this.workspace.set({ ...(distribution ? { distribution } : {}), ...(link ? { link } : {}) });
      }
      for (const [tab, pane] of this.paneOf) this.settlePane(tab, pane);
    } finally {
      this.settling = false;
    }
  }

  private settlePane(tab: string, pane: string): void {
    let snapshot: Snapshot;
    try {
      snapshot = this.workspace.pane(pane).snapshot() as unknown as Snapshot;
    } catch {
      return;
    }
    // The shared settings of this tab that differ here, checked at the link's door before any is applied: a value
    // this build refuses is left unapplied and named, never applied in part.
    const prefix = `pane/${tab}/setting/`;
    const patch: Record<string, unknown> = {};
    for (const change of this.replica.changes(WS)) {
      if (!change.field.startsWith(prefix)) continue;
      const named = settingByName(change.field.slice(prefix.length));
      const key = named && BROWSER_KEY.has(pythonName(named)) ? named : undefined;
      if (key && !near(change.value, snapshot.settings[key])) patch[key] = change.value;
    }
    if (Object.keys(patch).length) {
      const checked = checkSettings(patch, "link");
      if (checked.ok) this.workspace.pane(pane).set({ settings: checked.values as Settings });
      else console.warn("cavitas link: settings not applied", checked.refused);
    }
    const selection = this.replica.get(WS, FIELD.selection(tab));
    if (Array.isArray(selection) && !near(selection, this.picked(pane) ?? [])) this.workspace.command(pane, "view.show", { picked: selection });
    const params: Record<string, unknown> = {};
    const frame = this.replica.get(WS, FIELD.frame(tab));
    if (typeof frame === "number" && frame !== snapshot.frame) params.frame = frame;
    const camera = this.replica.get(WS, FIELD.camera(tab));
    if (camera !== null && !near(camera, snapshot.camera)) params.camera = camera;
    if (Object.keys(params).length) this.workspace.command(pane, "view.set", params);
  }

  /** The atoms picked in a pane, `{site, image}` each, or null when the pane cannot say yet. */
  private picked(pane: string): { site: number; image: number[] }[] | null {
    // This known method retains its synchronous contract (user, 2026-11-09).
    const state = this.workspace.command(pane, "view.state", {}) as Record<string, unknown>;
    if ("error" in state) return null;
    const picked = (state.result as { picked?: { site: number; image: number[] }[] } | undefined)?.picked;
    return picked ? picked.map(({ site, image }) => ({ site, image })) : null;
  }

  /**
   * Open a tab the shared Workspace has and this one does not: a cloud file is pulled first, by its hash; a view a
   * notebook serves on the cloud has its scene read there and carried over the link.
   */
  private async bring(tab: string, record: TabRecord): Promise<void> {
    const source = record.source;
    if (source.peer === this.peer) return;
    // Another Mac's own file is not reachable from here; its tab is known, and waits until that Mac shares it.
    if (source.peer !== this.remote.peer) return;
    this.pulling.add(tab);
    this.opening += 1;
    try {
      const local = source.kind === "file"
        ? await invoke<string>("link_pull", { host: this.host, path: source.path, hash: source.hash ?? null })
        : await this.readView(source.url);
      this.pulled.set(source.kind === "file" ? local : `linked:${local}`, source);
      const pane = await this.workspace.open(local);
      this.map(tab, pane);
    } finally {
      this.opening -= 1;
      this.pulling.delete(tab);
    }
  }

  /**
   * A file a cloud agent asked for (`tab.pull`): sent only if it is the file of a tab this Mac opened, in pieces the
   * app reads and hashes; anything else is answered with why it was not sent.
   */
  private async give(asked: Asked): Promise<void> {
    const ws = asked.ws ?? WS;
    const record = this.replica.tabs(ws).get(String(asked.tab));
    const reply = { route: "file", method: "put", ws, tab: asked.tab, peer: this.peer };
    if (record?.source.kind !== "file" || record.source.peer !== this.peer || record.source.path !== asked.path) {
      await this.call({ ...reply, failed: `${String(asked.path)} is not the file of a tab this Mac opened` }).catch(() => undefined);
      return;
    }
    try {
      await invoke("link_push", { host: this.host, path: record.source.path, ws, tab: asked.tab, peer: this.peer });
    } catch (failure) {
      await this.call({ ...reply, failed: `the Mac did not send ${record.source.path}: ${String(failure)}` }).catch(() => undefined);
    }
  }

  /** A cloud view's scene, read by the cloud on its own loopback and kept here under the name the host opens. */
  private async readView(url: string): Promise<string> {
    const answer = await this.call({ route: "http", url, path: "data" });
    if (answer.ok !== true) throw new Error(String(answer.error ?? `the cloud did not read the view at ${url}`));
    const bytes = Uint8Array.from(atob(String(answer.body)), (char) => char.charCodeAt(0));
    const name = `${CLOUD_VIEW}${this.host}/${url}`;
    cloudViews.set(name, JSON.parse(new TextDecoder().decode(bytes)) as { title?: string; scene: unknown });
    return name;
  }

  /** What the Cloud app and `cavitas sessions` show of this link. */
  async sessions(): Promise<Record<string, unknown>> {
    return { host: this.host, peer: this.peer, up: this.up, remote: await this.call({ route: "sessions" }) };
  }
}
