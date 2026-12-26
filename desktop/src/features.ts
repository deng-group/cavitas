import { runInstalledFeatures, type FeatureProvider, type InstalledFeature, type WorkspaceHandle } from "cavitas";
import { invoke, tauri } from "./bridge";
import { notice } from "./notice";

/** Installed features in the app (`spec/engine/extensions.md`): the Rust side holds the folder and the record and serves the scripts (`rust/cavitas-desktop/src/features.rs`), and this window runs what is on. */

interface Card { name: string; version: string; author: string | null; adds: string | null; python: boolean }

const ask = <T = null>(what: string, more: object = {}) => invoke<T>("feature_ask", { ask: { do: what, ...more } });
const said = (error: unknown) => String((error as Error)?.message ?? error);

/** A module is kept by its address for as long as the window lives, so one asked for again is given a new address. */
const loaded = new Map<string, number>();
function addressOf(id: string, version: string, script: string): string {
  const address = `${tauri.core.convertFileSrc("", "cavitas")}features/${id}/${version}/${script}`;
  const before = loaded.get(address) ?? 0;
  loaded.set(address, before + 1);
  return before ? `${address}#${before}` : address;
}

const provider: FeatureProvider = {
  manages: true,
  hint: "Drop a feature's zip on the window to install it.",
  list: () => ask<InstalledFeature[]>("list"),
  async load({ id, script }, version) {
    await ask("start", { feature: id, version });
    return import(/* @vite-ignore */ addressOf(id, version, script));
  },
  settle: async (feature, version, started) => { await ask("settle", { feature, version, started }); },
  turn: async (feature, on) => { await ask("turn", { feature, on }); },
  remove: async (feature) => { await ask("remove", { feature }); },
  // Another window changed them, or a command in a terminal while this one stood behind it.
  subscribe(heard) {
    const again = () => heard();
    window.addEventListener("focus", again);
    void tauri.event.listen("features-changed", again);
    return () => window.removeEventListener("focus", again);
  },
};

const card = document.querySelector<HTMLDialogElement>("#install")!;
const part = <E extends HTMLElement>(name: string) => card.querySelector<E>(`#install-${name}`)!;

/** Show what a zip would install and wait for the choice; Escape and closing it are Cancel. */
function chosen({ name, version, author, adds, python }: Card): Promise<boolean> {
  part("title").textContent = `${name} ${version}`;
  part("author").textContent = author ? `By ${author}` : "Author not given";
  part("adds").textContent = adds ?? "";
  part("adds").hidden = !adds;
  part("python").hidden = !python;
  return new Promise((resolve) => {
    const choose = (install: boolean) => { card.close(); resolve(install); };
    part<HTMLButtonElement>("yes").onclick = () => choose(true);
    part<HTMLButtonElement>("no").onclick = () => choose(false);
    card.oncancel = (event) => { event.preventDefault(); choose(false); };
    card.showModal();
    part("no").focus();
  });
}

export const isFeature = (path: string) => path.toLowerCase().endsWith(".zip");

/** Run what is installed in this window's tabs; the answer installs the zip at a path once the person has read its card. */
export function startFeatures(workspace: WorkspaceHandle): (path: string) => Promise<void> {
  const tell = (message: string) => notice(message, "warning");
  const runner = runInstalledFeatures(provider, workspace.features, tell);
  void runner.sync().catch((error) => tell(said(error)));
  let last: Promise<void> = Promise.resolve();
  const install = async (path: string) => {
    try {
      const looked = await ask<Card>("look", { path });
      if (!(await chosen(looked))) return;
      if (looked.python) notice(`Setting up the Python of ${looked.name}`);
      await ask("install", { path });
      notice(`Installed ${looked.name} ${looked.version}`);
      await runner.sync();
    } catch (error) {
      tell(`${path.split(/[\\/]/).at(-1)}: ${said(error)}`);
    }
  };
  // Several zips are asked about one after another.
  return (path) => (last = last.then(() => install(path)));
}
