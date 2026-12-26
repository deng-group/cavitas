/**
 * The features installed on this machine, in the viewers of one page (`spec/engine/extensions.md`): which are on, started
 * and taken away as that changes, and a new version tried in place of the one in use. The page's host says what is
 * installed and hands over the scripts: the app (`desktop/src/features.ts`) or the Python behind a page
 * (`page-provider.ts`). One provider serves every pane.
 */
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { Feature, Features } from "./types";

export interface InstalledFeature {
  id: string;
  name: string;
  /** The version in use. */
  version: string;
  /** A newer one beside it, which replaces it once it has started. */
  next: string | null;
  on: boolean;
  engineApi: string;
  /** The file that exports the feature. */
  script: string;
  author: string | null;
  /** What it adds, in a line. */
  adds: string | null;
  /** Whether it runs Python. */
  python: boolean;
  /** It runs from the folder it is being written in, and is not installed. */
  folder?: boolean;
}

export interface FeatureProvider {
  /** Whether features can be turned on and off, updated and removed from here; a page with nothing behind it only runs its own. */
  readonly manages: boolean;
  /** How one is installed here, said where none is. */
  readonly hint?: string;
  list(): Promise<readonly InstalledFeature[]>;
  /** What the script of one version exports. */
  load(feature: InstalledFeature, version: string): Promise<unknown>;
  /** The waiting version started, and replaces the one in use; or it did not, and goes. */
  settle(id: string, version: string, started: boolean): Promise<void>;
  turn(id: string, on: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  /** What went wrong in a feature, for whoever writes it. */
  told?(id: string, sentence: string): void;
  /** Hears that the list changed, or that the files of the feature `id` did. */
  subscribe?(heard: (id?: string) => void): () => void;
}

interface State {
  provider: FeatureProvider | null;
  listed: readonly InstalledFeature[] | null;
  /** Why a feature that is on does not run, or not in its new version, by its id. */
  troubles: Readonly<Record<string, string>>;
}

export const installed = createStore<State>(() => ({ provider: null, listed: null, troubles: {} }));
export const useInstalled = <T>(select: (state: State) => T): T => useStore(installed, select);

export interface InstalledRunner {
  /** Read what is installed and run what is on; resolves once nothing is left to start or take away. */
  sync(): Promise<void>;
  turn(id: string, on: boolean): Promise<void>;
  remove(id: string): Promise<void>;
  stop(): void;
}

/** How long a picture waits for a feature that works before it answers. */
const START_WAIT = 10_000;
let firstStart: Promise<unknown> = Promise.resolve();
/** Resolves once this page's features have started or failed to, or after ten seconds of one that is still at work. */
export const pageFeaturesStarted = (): Promise<unknown> => Promise.race([firstStart, new Promise((resolve) => setTimeout(resolve, START_WAIT))]);
export const starting = (started: Promise<unknown>): void => { firstStart = started; };

let runner: InstalledRunner | null = null;
/** What runs this page's installed features, for the panel's switches. */
export const installedRunner = (): InstalledRunner | null => runner;

const why = (error: unknown): string => {
  const told = error instanceof Error && error.cause !== undefined ? error.cause : error;
  return (told instanceof Error ? told.message : String(told)).replace(/^cavitas: /, "");
};

/** The feature a script exports, under the names its manifest gives it. */
export function featureOf(module: unknown, { id, name, engineApi, script }: InstalledFeature): Feature {
  const held = module as { default?: Partial<Feature> } & Partial<Feature>;
  const given = typeof held?.default?.activate === "function" ? held.default : held;
  if (typeof given?.activate !== "function") throw new Error(`${script} exports no activate(api)`);
  if (given.id !== undefined && given.id !== id) throw new Error(`${script} calls itself ${given.id}, and its manifest ${id}`);
  return {
    id, name, engineApi,
    icon: typeof given.icon === "string" ? given.icon : undefined,
    ...(typeof given.fits === "function" && { fits: (run) => given.fits!(run) }),
    activate: (api) => given.activate!(api),
  };
}

/** Run the features `provider` lists in the viewers `into` reaches, and say what goes wrong with `tell`. */
export function runInstalled(provider: FeatureProvider, into: Features, tell: (message: string) => void): InstalledRunner {
  const running = new Map<string, string>();
  /** The version that did not start, so it is not tried again until somebody asks. */
  const failed = new Map<string, string>();
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;
  let stopped = false;
  const inTurn = (work: () => Promise<void>): Promise<void> => {
    waiting += 1;
    const done = last.then(() => (stopped ? undefined : work())).finally(() => { waiting -= 1; });
    last = done.catch(() => {});
    return done;
  };
  const settled = async () => { while (waiting) await last; };

  const trouble = (id: string, sentence: string | null) => installed.setState(({ troubles }) => {
    const { [id]: _gone, ...rest } = troubles;
    return { troubles: sentence === null ? rest : { ...rest, [id]: sentence } };
  });
  const leave = async (id: string) => {
    if (running.delete(id)) await into.remove(id);
  };
  const read = async () => {
    const listed = await provider.list();
    installed.setState({ listed });
    return listed;
  };

  async function start(entry: InstalledFeature): Promise<void> {
    const { id, name, version } = entry;
    let taken = false;
    try {
      const feature = featureOf(await provider.load(entry, version), entry);
      await leave(id);
      taken = true;
      running.set(id, version);
      await into.add(feature);
      failed.delete(id);
      trouble(id, null);
    } catch (error) {
      if (taken) running.delete(id);
      failed.set(id, version);
      trouble(id, why(error));
      const sentence = `${name} did not start: ${why(error)}`;
      tell(sentence);
      console.error(`cavitas: ${sentence}`);
      provider.told?.(id, sentence);
    }
  }

  /** Run the version that waits. It says how that went where it first starts, which may be in a tab opened later. */
  async function attempt(entry: InstalledFeature, next: string): Promise<void> {
    const { id, name, version } = entry;
    let said = false;
    const outcome = (error?: unknown) => {
      if (said) return;
      said = true;
      void inTurn(async () => {
        if (error === undefined) {
          await provider.settle(id, next, true);
          failed.delete(id);
          trouble(id, null);
        } else {
          await leave(id);
          await provider.settle(id, next, false);
          await start({ ...entry, next: null });
          const sentence = `${name} ${next} did not start, so ${version} is kept: ${why(error)}`;
          trouble(id, sentence);
          tell(sentence);
        }
        await read();
      }).catch((lost) => tell(why(lost)));
    };
    try {
      const feature = featureOf(await provider.load(entry, next), entry);
      await leave(id);
      running.set(id, next);
      await into.add({
        ...feature,
        async activate(api) {
          try {
            await feature.activate(api);
          } catch (error) {
            outcome(error);
            throw error;
          }
          outcome();
        },
      });
    } catch (error) {
      outcome(error);
    }
  }

  async function match(): Promise<void> {
    const listed = await read();
    for (const id of [...running.keys()]) {
      const entry = listed.find((each) => each.id === id);
      if (!entry?.on || ![entry.version, entry.next].includes(running.get(id)!)) await leave(id);
    }
    for (const entry of listed) {
      const wanted = (provider.manages && entry.next) || entry.version;
      if (!entry.on || running.get(entry.id) === wanted || failed.get(entry.id) === wanted) continue;
      if (wanted === entry.version) await start(entry);
      else await attempt(entry, wanted);
    }
  }

  const sync = async () => { await inTurn(match); await settled(); };
  const unsubscribe = provider.subscribe?.((id) => {
    if (id === undefined) return void sync().catch((error) => tell(why(error)));
    void inTurn(async () => {
      const entry = (await read()).find((each) => each.id === id);
      if (entry?.on) await start(entry);
    }).catch((error) => {
      tell(why(error));
      console.error(`cavitas: ${why(error)}`);
      provider.told?.(id, why(error));
    });
  });
  runner = {
    sync,
    async turn(id, on) {
      failed.delete(id);
      trouble(id, null);
      await inTurn(() => provider.turn(id, on));
      await sync();
    },
    async remove(id) {
      try {
        await inTurn(async () => { await leave(id); await provider.remove(id); });
        failed.delete(id);
        trouble(id, null);
      } finally {
        await sync();
      }
    },
    stop() {
      stopped = true;
      unsubscribe?.();
      installed.setState({ provider: null, listed: null, troubles: {} });
      runner = null;
    },
  };
  installed.setState({ provider });
  return runner;
}
