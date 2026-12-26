/** The features of a page Python wrote: the scripts it carries, and, while its Python answers, the rest of what is installed (`cavitas/features/page.py`). */
import { askPython, KERNEL_TIMEOUT, pythonChannel, requestId } from "../lib/pythonChannel";
import type { Runtime } from "../state/runtime";
import type { FeatureProvider, InstalledFeature } from "./installed";
import { runPageScript } from "./page-script";
import { troubleTold } from "./registry";

export interface CarriedFeature extends InstalledFeature {
  /** Its script by version, as `cavitas/features/script.py` writes it for a page. */
  scripts: Record<string, string>;
}

/** A kernel answers once the cell it is running ends, however long that takes. */
const NEVER = 2 ** 31 - 1;

const addressOf = ({ id, script }: InstalledFeature, version: string) => `cavitas-features/${id}/${version}/${script}`;

/** The features a page with no Python carries. */
export function carriedProvider(carried: readonly CarriedFeature[]): FeatureProvider {
  const unmanaged = async () => { throw new Error("this page has no Python behind it to change what is installed"); };
  return {
    manages: false,
    list: async () => carried,
    load: (feature, version) => runPageScript((feature as CarriedFeature).scripts[version], addressOf(feature, version)),
    settle: unmanaged,
    turn: unmanaged,
    remove: unmanaged,
  };
}

export function pageProvider(carried: readonly CarriedFeature[], runtime: Runtime): FeatureProvider {
  if (pythonChannel() === null) return carriedProvider(carried);
  const ask = async <T>(what: string, more: object = {}, timeout = KERNEL_TIMEOUT): Promise<T> => {
    const answer = await askPython("compute", { id: requestId(), compute: { op: "features", do: what, ...more } } as { id: string }, timeout, runtime) as T & { ok?: boolean; error?: string };
    if (!answer.ok) throw new Error(answer.error ?? "the session did not answer");
    return answer;
  };
  /** A served page may be loaded again long after it was written, so its features are asked for; a kernel may be busy, so a notebook's page starts with those it carries. */
  const served = pythonChannel() === "loopback";
  /** The scripts that came with the page, each used once: asked for again, a script may have changed. */
  const scripts = new Map<string, string>();
  for (const feature of carried) for (const [version, text] of Object.entries(feature.scripts)) scripts.set(addressOf(feature, version), text);
  let unread = true;
  const writing = new Set(carried.filter(({ folder }) => folder).map(({ id }) => id));
  return {
    manages: true,
    hint: "Install one with cavitas install x.zip in a terminal, or cavitas.features.install(\"x.zip\") in Python.",
    async list() {
      const first = unread;
      unread = false;
      if (first && !served) return carried;
      try {
        const { features } = await ask<{ features: InstalledFeature[] }>("list");
        // One that is being written may have changed since the page was.
        if (first) for (const feature of features) if (feature.folder) scripts.delete(addressOf(feature, feature.version));
        return features;
      } catch (error) {
        if (first) return carried;
        throw error;
      }
    },
    async load(feature, version) {
      const address = addressOf(feature, version);
      const held = scripts.get(address);
      scripts.delete(address);
      if (held !== undefined) return runPageScript(held, address);
      if (feature.python) await ask("start", { feature: feature.id, version });
      return runPageScript((await ask<{ script: string }>("script", { feature: feature.id, version })).script, address);
    },
    async settle(id, version, started) { await ask("settle", { feature: id, version, started }, NEVER); },
    async turn(id, on) { await ask("turn", { feature: id, on }); },
    async remove(id) { await ask("remove", { feature: id }); },
    told(id, sentence) { if (writing.has(id)) void ask("told", { feature: id, sentence }).catch(() => {}); },
    subscribe(heard) {
      let open = true;
      const follow = async (feature: string) => {
        for (let seen: string | null = null; open;) {
          const told: { seen: string } = await ask("changed", { feature, seen }, NEVER);
          if (open && seen !== null && told.seen !== seen) heard(feature);
          seen = told.seen;
        }
      };
      for (const id of writing) void follow(id).catch(() => {});
      const tell = (id: string, sentence: string) => this.told!(id, sentence);
      troubleTold.add(tell);
      return () => { open = false; troubleTold.delete(tell); };
    },
  };
}
