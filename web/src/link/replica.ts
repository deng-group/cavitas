/**
 * One Workspace as every linked peer holds it (`spec/desktop/cloud-link.md`).
 *
 * The Workspace is a map of fields, each a stamped value: a tab's source, the strip and its splits, the frame mode
 * and links, and each tab's camera, frame, selection and settings. A change sets one field. A peer keeps, for every
 * field, the newest change it has seen ("newest change wins", `settings/clock.ts`), so peers that have seen the same
 * changes hold the same Workspace whatever order the changes came in. A change that is not newer than what a peer
 * holds is dropped there and not passed on, which is what keeps a change from going round a ring of links for ever.
 *
 * Nothing here knows a socket, a file or a picture: the cloud service and the Mac app each hold one of these and
 * carry its changes over the link.
 */
import { clock, merge, newer, receive, tick, type Clock, type Stamp, type Stamped } from "../settings/clock";
import { EMPTY, type Model } from "../workspace/model";

/** One field set on one Workspace: what crosses the link. `value` null takes the field away (a closed tab). */
export interface Change {
  readonly ws: string;
  readonly field: string;
  readonly value: unknown;
  readonly at: Stamp;
  /** Who made it: `<side> <person|agent name>`, as the settings component records it. */
  readonly by?: string;
}

/** Where a tab's file is, as the peers name it. The bytes are fetched from the peer that holds them, by hash. */
export type Source =
  | { kind: "file"; peer: string; host: string; path: string; size?: number; hash?: string }
  | { kind: "linked"; peer: string; url: string };

export interface TabRecord {
  readonly source: Source;
  readonly title: string;
  /** A copy of a Mac's file that the cloud pulled, where the cloud keeps it and its hash. */
  readonly copy?: { readonly path: string; readonly hash: string };
}

/** The fields of a Workspace. A tab is named by an id every peer shares; each peer maps it to its own pane. */
export const FIELD = {
  layout: "layout",
  distribution: "distribution",
  link: "link",
  tab: (tab: string) => `tab/${tab}`,
  frame: (tab: string) => `pane/${tab}/frame`,
  camera: (tab: string) => `pane/${tab}/camera`,
  selection: (tab: string) => `pane/${tab}/selection`,
  setting: (tab: string, key: string) => `pane/${tab}/setting/${key}`,
} as const;

/** A view a notebook or script serves: `http` on loopback, a port, and the session's name, `cavitas-` and ten hex. */
const SERVED_VIEW = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/(cavitas-[0-9a-f]{10})\/$/;
/** The session's name of a served view's address, or null for any other address. */
export const servedView = (url: unknown): string | null => (typeof url === "string" ? SERVED_VIEW.exec(url)?.[2] ?? null : null);

/** How long a dropped link waits before its next try: sooner at first, then every half minute. */
export const reconnectDelay = (attempt: number): number => [1000, 3000, 10_000][attempt] ?? 30_000;

/** A tab's id: the peer that opened it and that peer's count, so two peers never make the same one. */
export const tabId = (peer: string, n: number): string => `${peer}#${n}`;

export class Replica {
  readonly peer: string;
  private readonly time: Clock;
  private readonly fields = new Map<string, Map<string, Stamped<unknown>>>();
  private opened = 0;

  constructor(peer: string, now?: number) {
    this.peer = peer;
    this.time = clock(peer, now);
  }

  /** Make a change here: stamp it, keep it, and return it for the links. */
  set(ws: string, field: string, value: unknown, by?: string): Change {
    const change: Change = { ws, field, value, at: tick(this.time), by };
    this.keep(change);
    return change;
  }

  /** Take a change from a link. True when it was newer than what this peer had, and so is to be passed on. */
  apply(change: Change): boolean {
    receive(this.time, change.at);
    const held = this.of(change.ws).get(change.field);
    if (held !== undefined && !newer(change.at, held.at)) return false;
    this.keep(change);
    return true;
  }

  private keep(change: Change): void {
    const fields = this.of(change.ws);
    fields.set(change.field, merge(fields.get(change.field), { value: change.value, at: change.at, by: change.by }));
  }

  private of(ws: string): Map<string, Stamped<unknown>> {
    let fields = this.fields.get(ws);
    if (!fields) this.fields.set(ws, (fields = new Map()));
    return fields;
  }

  /** The Workspaces this peer holds. */
  workspaces(): string[] {
    return [...this.fields.keys()];
  }

  get(ws: string, field: string): unknown {
    return this.fields.get(ws)?.get(field)?.value ?? null;
  }

  /** The stamped field, with who set it and when. */
  stamped(ws: string, field: string): Stamped<unknown> | undefined {
    return this.fields.get(ws)?.get(field);
  }

  /** Every field of a Workspace as changes: what a peer is sent when a link is made, and what is saved to disk. */
  changes(ws: string): Change[] {
    return [...(this.fields.get(ws) ?? new Map<string, Stamped<unknown>>())].map(([field, held]) => ({
      ws, field, value: held.value, at: held.at, by: held.by,
    }));
  }

  layout(ws: string): Model {
    return (this.get(ws, FIELD.layout) as Model | null) ?? EMPTY;
  }

  /** The open tabs, by id. A closed tab's field is null and is left out. */
  tabs(ws: string): Map<string, TabRecord> {
    const tabs = new Map<string, TabRecord>();
    for (const [field, held] of this.fields.get(ws) ?? []) {
      if (field.startsWith("tab/") && held.value !== null) tabs.set(field.slice(4), held.value as TabRecord);
    }
    return tabs;
  }

  /** A new tab id of this peer's own. */
  newTab(): string {
    this.opened += 1;
    return tabId(this.peer, this.opened);
  }

  /**
   * Continue counting after every tab this peer ever opened (read back from disk), closed ones included: a tab id is
   * never given twice, so a new tab never inherits what an old one of the same id left behind.
   */
  resume(ws: string): void {
    for (const field of this.fields.get(ws)?.keys() ?? []) {
      const id = field.startsWith("tab/") ? field.slice(4) : field.startsWith("pane/") ? field.slice(5, field.indexOf("/", 5)) : null;
      if (!id) continue;
      const at = id.lastIndexOf("#");
      if (id.slice(0, at) === this.peer) this.opened = Math.max(this.opened, Number(id.slice(at + 1)) || 0);
    }
  }
}
