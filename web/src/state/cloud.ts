/**
 * The Cloud app's provider (`spec/desktop/cloud-link.md`, "The Cloud app").
 *
 * Linking is the host's to do: the Mac app opens the SSH connection and holds the shared Workspace. A host that can
 * link provides this, and the panel then shows the Cloud app; a page with no provider (a notebook, a browser) shows
 * none. One provider serves every pane of the page, as the link is the window's, not a pane's.
 */
import { useSyncExternalStore } from "react";

/** One link as the Cloud app shows it. */
export interface CloudLinkView {
  host: string;
  /** This window's name among the link's peers. */
  peer: string;
  up: boolean;
  /** What the cloud says it holds: its Workspaces and tabs, the peers linked to it, its jobs. */
  remote?: Record<string, unknown>;
}

/** One change across a link, newest first: what changed, by whom, when. */
export interface CloudChange {
  host: string;
  field: string;
  by?: string;
  at: number;
  /** Made here, or heard from the cloud. */
  here: boolean;
}

/**
 * One step of whether this window can link to a cloud, in words a person can act on
 * (`spec/desktop/cloud-link.md`, "The Cloud app"): reach the host over SSH, find cloud cavitas running there, link.
 */
export interface CloudStep {
  step: "ssh" | "service" | "link";
  state: "pending" | "ok" | "failed" | "skipped";
  /** What happened, in a few words: "reached", "not running". */
  said?: string;
  /** Why it failed, in a sentence. */
  why?: string;
  /** The one thing to do next, and a line to type for it when there is one. */
  fix?: string;
  code?: string;
}

/** The steps for one host, in order; `ok` when every one before the link passed. */
export interface CloudCheck {
  host: string;
  ok: boolean;
  steps: CloudStep[];
}

/**
 * A cloud set up in the Cloud app: `name` is what the app and `cavitas link NAME` call it. With an `address`, the
 * app reaches it as `user@address:port` with `key`; without one, `name` is a host of the account's ~/.ssh/config.
 */
export interface CloudSetup {
  name: string;
  address: string;
  user: string;
  port?: number | null;
  key: string;
}

export interface CloudProvider {
  /** Clouds this window has linked to before, or knows of, offered first. */
  hosts(): string[];
  /** The clouds set up on this machine; nothing is checked or linked until the person presses. */
  clouds?(): Promise<CloudSetup[]>;
  /** Add a cloud, or change the one called `previous`; resolves to the list as it now stands, refuses with a sentence. */
  saveCloud?(cloud: CloudSetup, previous?: string): Promise<CloudSetup[]>;
  removeCloud?(name: string): Promise<CloudSetup[]>;
  /** The cloud's own settings on `host` (its `cloud.json`: the job runner and its options), read over SSH on a press. */
  cloudSettings?(host: string): Promise<Record<string, unknown>>;
  /** Write them whole; cloud cavitas reads them when it starts. */
  saveCloudSettings?(host: string, settings: Record<string, unknown>): Promise<void>;
  /** Restart cloud cavitas on `host`, so it reads its settings again. */
  restartCloud?(host: string): Promise<void>;
  /** The host's own file picker, for an SSH key; null when nothing was chosen. */
  chooseKey?(): Promise<string | null>;
  /** Whether `host` can be linked, without linking: one SSH call that reads no secret and changes nothing. */
  check?(host: string): Promise<CloudCheck>;
  links(): Promise<CloudLinkView[]>;
  connect(host: string): Promise<void>;
  disconnect(host: string): Promise<void>;
  recent(): CloudChange[];
  /** Called whenever a link or its changes move, so the app reads again. */
  subscribe(listener: () => void): () => void;
}

let provider: CloudProvider | null = null;
const listeners = new Set<() => void>();

/** Give the page its Cloud app; null takes it away. */
export function provideCloud(next: CloudProvider | null): void {
  provider = next;
  for (const listener of listeners) listener();
}

export function useCloudProvider(): CloudProvider | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => provider,
    () => null,
  );
}
