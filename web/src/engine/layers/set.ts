/** Per-mount transactions. No drawing, clocks or atom scans without a contribution. */
import { bindLayer, checkLayerId, type BoundLayer, type LayerContext } from "./binding";
import { LayerPatchSchema, parseLayerDescription, type LayerDescription, type LayerPatch } from "./schema";
import { refuse } from "./resources";

export interface Layers {
  set(id: string, description: LayerDescription): Promise<void>;
  update(id: string, patch: LayerPatch): Promise<void>;
  remove(id: string): Promise<void>;
}
export class LayerSet implements Layers {
  ready: Promise<void> = Promise.resolve();
  readonly entries = new Map<string, BoundLayer>();
  private listeners = new Set<() => void>();
  private tail: Promise<void> = Promise.resolve();
  private abort = new AbortController();
  constructor(private context: () => LayerContext) {}
  snapshot(): Record<string, LayerDescription> { return structuredClone(Object.fromEntries([...this.entries].map(([id, layer]) => [id, layer.description]))); }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  settled(): Promise<void> { return this.tail.catch(() => {}); }
  async waitFrame(time: number): Promise<void> {
    await this.ready; await this.settled(); this.abort.signal.throwIfAborted();
    const available = () => [...this.entries.values()].every(layer => {
      const d = layer.description;
      if (d.visible === false || d.window?.mode === "absolute" && (time < d.window.start || time > d.window.end)) return true;
      const at = d.time.mode === "static" ? 0 : Math.max(0, Math.min(layer.frames.length - 1, Math.floor(time)));
      return layer.frames[at] !== null && (time === Math.floor(time) || at === layer.frames.length - 1 || layer.frames[at + 1] !== null);
    });
    if (available()) return;
    await new Promise<void>((resolve, reject) => {
      const done = () => { stop(); this.abort.signal.removeEventListener("abort", abort); };
      const abort = () => { done(); reject(this.abort.signal.reason); };
      const stop = this.subscribe(() => { if (available()) { done(); resolve(); } });
      this.abort.signal.addEventListener("abort", abort, { once: true });
    });
  }
  private transaction(work: () => Promise<void>): Promise<void> {
    const result = this.tail.catch(() => {}).then(() => { this.abort.signal.throwIfAborted(); return work(); });
    this.tail = result; return result;
  }
  set(id: string, description: LayerDescription): Promise<void> {
    let input: LayerDescription;
    try { input = parseLayerDescription(description); } catch (error) { return Promise.reject(error); }
    return this.transaction(async () => {
      checkLayerId(id);
      const layer = await bindLayer(input, this.context(), this.abort.signal);
      const next = new Map(this.entries); next.set(id, layer); this.checkConflicts(next);
      this.entries.set(id, layer); this.changed();
    });
  }
  update(id: string, patch: LayerPatch): Promise<void> {
    const parsed = LayerPatchSchema.safeParse(patch);
    if (!parsed.success) return Promise.reject(Error(`layers.${id}.patch: expected ${parsed.error.message}`));
    return this.transaction(async () => {
      checkLayerId(id);
      const before = this.entries.get(id); if (!before) refuse(id, "an existing layer for update");
      const value: any = { ...before.description };
      for (const [key, field] of Object.entries(parsed.data)) if (field === null) delete value[key]; else value[key] = field;
      const layer = await bindLayer(value, this.context(), this.abort.signal);
      const next = new Map(this.entries); next.set(id, layer); this.checkConflicts(next);
      this.entries.set(id, layer); this.changed();
    });
  }
  remove(id: string): Promise<void> { return this.transaction(async () => { checkLayerId(id); if (this.entries.delete(id)) this.changed(); }); }
  replace(values: Record<string, LayerDescription>): Promise<void> {
    return this.transaction(async () => {
      const next = new Map<string, BoundLayer>();
      for (const [id, description] of Object.entries(values)) { checkLayerId(id); next.set(id, await bindLayer(description, this.context(), this.abort.signal)); }
      this.checkConflicts(next); this.entries.clear(); for (const [id, layer] of next) this.entries.set(id, layer); this.changed();
    });
  }
  private checkConflicts(entries: Map<string, BoundLayer>): void {
    // Reserve declarations over their lifetime, independently of visible time.
    const owners = new Map<string, Map<number, string>>(), namespaces = new Map<string, string>(), keywords = new Map<string, string>();
    for (const [id, layer] of entries) {
      const namespace = layer.description.settings?.namespace;
      if (namespace && namespaces.has(namespace)) refuse(`${id}.settings.namespace`, `a namespace distinct from layer ${namespaces.get(namespace)}`);
      if (namespace) namespaces.set(namespace, id);
      if (namespace) for (const name of Object.keys(layer.description.settings!.schema.properties as object ?? {})) {
        const key = `${namespace}.${name}`.replaceAll(".", "_").replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
        if (keywords.has(key)) refuse(`${id}.settings.${name}`, `a keyword distinct from layer ${keywords.get(key)}`);
        keywords.set(key, id);
      }
      for (const frame of layer.frames) for (const channel of frame?.atomChannels ?? []) {
        let target = owners.get(channel.target); if (!target) owners.set(channel.target, target = new Map());
        const count = channel.sites?.length ?? this.context().sites;
        for (let at = 0; at < count; at++) {
          const site = channel.sites?.[at] ?? at, previous = target.get(site);
          if (previous && previous !== id) refuse(`${id}.atomChannels.${channel.target}`, `exclusive site ${site}; already owned by layer ${previous}`);
          target.set(site, id);
        }
      }
    }
  }
  private changed(): void { for (const listener of this.listeners) listener(); }
  dispose(): void { this.abort.abort(); this.entries.clear(); this.listeners.clear(); }
}
