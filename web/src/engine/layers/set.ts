/** Per-mount transactions. No drawing, clocks or atom scans without a contribution. */
import { encoded } from "./arrays";
import { bindLayer, checkLayerId, type BoundLayer, type LayerContext } from "./binding";
import { settingKeyword } from "./checks";
import { gathered, isFramed, mapped, weigh } from "./frames";
import { refuse, type Numeric, type Resource } from "./resources";
import { readAt, showing } from "./sample";
import { parseLayerDescription, parseLayerPatch, type LayerDescription, type LayerPatch, type WireDescription } from "./schema";

export interface Layers {
  /** Draw a layer under a name, in place of the one that has it. Resolves once it is drawn; rejects, naming the field, where the description is wrong. */
  set(id: string, description: LayerDescription): Promise<void>;
  update(id: string, patch: LayerPatch): Promise<void>;
  /** Take a layer away; nothing happens where there is none. */
  remove(id: string): Promise<void>;
}
export class LayerSet implements Layers {
  ready: Promise<void> = Promise.resolve();
  readonly entries = new Map<string, BoundLayer>();
  private listeners = new Set<() => void>();
  private tail: Promise<void> = Promise.resolve();
  private abort = new AbortController();
  /** The layers whoever drew them works out again, which are not written with the scene. */
  private readonly derived = new Set<string>();
  private readonly written = new WeakMap<LayerDescription, WireDescription>();
  /** The last frame that could not be read, for whoever waits on it. */
  private problem: unknown;
  constructor(private context: () => LayerContext) {}
  /** How many atoms the scene has. */
  get sites(): number { return this.context().sites; }
  /** The descriptions that are saved, as they are held: frozen, their arrays in place. */
  descriptions(): Record<string, LayerDescription> { return Object.fromEntries(this.kept().map(([id, layer]) => [id, layer.description])); }
  private kept(): [string, BoundLayer][] { return [...this.entries].filter(([id]) => !this.derived.has(id)); }
  /** The descriptions as they are saved, their arrays as bytes. An array read live, a frame at a time, is refused: `save` reads it. */
  snapshot(ids: Iterable<string> = this.kept().map(([id]) => id)): Record<string, WireDescription> {
    return Object.fromEntries([...ids].map(id => [id, this.writtenOf(this.entries.get(id)!)]));
  }
  /** The layers that can be written as they stand: all but those read live, or holding more than `most` bytes of arrays. */
  saved(most = Infinity): Record<string, WireDescription> {
    return this.snapshot(this.kept().filter(([, layer]) => !isLive(layer) && weigh(layer.description) + weigh([...layer.resources.values()]) <= most).map(([id]) => id));
  }
  /** `snapshot`, with every frame of the arrays read live read first. */
  async save(): Promise<Record<string, WireDescription>> {
    const context = this.context();
    return Object.fromEntries(await Promise.all(this.kept().map(async ([id, layer]) => {
      if (!isLive(layer)) return [id, this.writtenOf(layer)];
      const { time, resources, ...rest } = layer.description as any;
      const kept = Object.fromEntries(Object.entries<Resource>(resources ?? {}).filter(([name, { encoding }]) => encoding !== "source" || layer.resources.has(name)));
      return [id, encoded({ ...rest, resources: kept, time: { ...time, data: await gathered(time.data, resources, layer.resources, context, this.abort.signal) } }, context.frames, layer.resources)];
    })));
  }
  private writtenOf({ description, resources }: BoundLayer): WireDescription {
    let written = this.written.get(description);
    if (!written) this.written.set(description, written = encoded(description, this.context().frames, resources) as WireDescription);
    return written;
  }
  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  /** Say that a declared setting has a new value: the layers that name it are drawn again. */
  settingsChanged(): void { this.changed(); }
  settled(): Promise<void> { return this.tail.catch(() => {}); }
  /** Whether a playing run may move on to `frame`, every layer drawn there having it. */
  has(frame: number, ahead = false): boolean { return [...this.entries.values()].every(layer => !showing(layer, frame) || layer.has(frame, ahead)); }
  async waitFrame(time: number): Promise<void> {
    await this.ready; await this.settled(); this.abort.signal.throwIfAborted();
    this.problem = undefined;
    const available = () => [...this.entries.values()].every(layer => {
      if (!showing(layer, time)) return true;
      layer.want(time);
      return readAt(layer, time);
    });
    if (available()) return;
    await new Promise<void>((resolve, reject) => {
      const done = () => { stop(); this.abort.signal.removeEventListener("abort", abort); };
      const abort = () => { done(); reject(this.abort.signal.reason); };
      const stop = this.subscribe(() => { if (this.problem) { done(); reject(this.problem); } else if (available()) { done(); resolve(); } });
      this.abort.signal.addEventListener("abort", abort, { once: true });
    });
  }
  private transaction(work: () => Promise<void>): Promise<void> {
    const result = this.tail.catch(() => {}).then(() => { this.abort.signal.throwIfAborted(); return work(); });
    this.tail = result; return result;
  }
  private bind(description: LayerDescription, before?: BoundLayer): Promise<BoundLayer> {
    const context = this.context();
    return bindLayer(description, { ...context, failed: error => { this.problem = error; context.failed?.(error); this.changed(); } },
      this.abort.signal, { before, arrived: () => this.changed() });
  }
  private publish(id: string, layer: BoundLayer): void {
    this.checkConflicts(new Map(this.entries).set(id, layer));
    this.entries.set(id, layer); this.changed();
  }
  set(id: string, description: LayerDescription, { saved = true }: { saved?: boolean } = {}): Promise<void> {
    let input: LayerDescription;
    try { checkLayerId(id); input = parseLayerDescription(description); } catch (error) { return Promise.reject(error); }
    return this.transaction(async () => {
      const bound = await this.bind(input, this.entries.get(id));
      if (saved) this.derived.delete(id); else this.derived.add(id);
      this.publish(id, bound);
    });
  }
  update(id: string, patch: LayerPatch): Promise<void> {
    let parsed: LayerPatch;
    try { checkLayerId(id); parsed = parseLayerPatch(patch); } catch (error) { return Promise.reject(error); }
    return this.transaction(async () => {
      const before = this.entries.get(id) ?? refuse(id, `an existing layer for update; there are ${[...this.entries.keys()].join(", ") || "none"}`);
      const value: any = { ...before.description };
      for (const [key, field] of Object.entries(parsed)) if (field === null) delete value[key]; else value[key] = field;
      this.publish(id, await this.bind(Object.freeze(value), before));
    });
  }
  remove(id: string): Promise<void> { return this.transaction(async () => { checkLayerId(id); this.derived.delete(id); if (this.entries.delete(id)) this.changed(); }); }
  replace(values: Record<string, LayerDescription>): Promise<void> {
    return this.transaction(async () => {
      const next = new Map([...this.entries].filter(([id]) => this.derived.has(id)));
      for (const [id, description] of Object.entries(values)) { checkLayerId(id); next.set(id, await this.bind(parseLayerDescription(description), this.entries.get(id))); }
      this.checkConflicts(next); this.entries.clear(); for (const [id, layer] of next) this.entries.set(id, layer); this.changed();
    });
  }
  private checkConflicts(entries: Map<string, BoundLayer>): void {
    // Reserve declarations over their lifetime, independently of visible time.
    const namespaces = new Map<string, string>(), keywords = new Map<string, string>(), claims = new Map<string, Claim[]>();
    for (const [id, layer] of entries) {
      const namespace = layer.description.settings?.namespace, before = namespace && namespaces.get(namespace);
      // Layers of one feature share its settings: the same namespace, declaring the same properties.
      const shared = before && JSON.stringify(entries.get(before)!.description.settings!.schema) === JSON.stringify(layer.description.settings!.schema);
      if (before && !shared) refuse(`${id}.settings.namespace`, `a namespace distinct from layer ${before}, or the same settings schema`);
      if (namespace) namespaces.set(namespace, id);
      if (namespace && !shared) for (const name of Object.keys((layer.description.settings!.schema as any).properties ?? {})) {
        const key = settingKeyword(namespace, name);
        if (keywords.has(key)) refuse(`${id}.settings.${name}`, `a keyword distinct from layer ${keywords.get(key)}`);
        keywords.set(key, id);
      }
      for (const frame of layer.frames) for (const channel of frame?.atomChannels ?? []) {
        const target = claims.get(channel.target) ?? []; claims.set(channel.target, target);
        if (!target.some(claim => claim.id === id && claim.sites === channel.sites)) target.push({ id, sites: channel.sites });
      }
    }
    for (const [target, held] of claims) if (new Set(held.map(claim => claim.id)).size > 1) refuseShared(target, held);
  }
  private changed(): void { for (const listener of this.listeners) listener(); }
  dispose(): void { this.abort.abort(); this.entries.clear(); this.listeners.clear(); }
}
/** The sites a layer's values own for one target; null for every site. */
interface Claim { id: string; sites: Numeric | null }
function refuseShared(target: string, claims: readonly Claim[]): void {
  const owners = new Map<number, string>(), whole = claims.find(claim => !claim.sites);
  const clash = (id: string, site: number, owner: string) => refuse(`${id}.atomChannels.${target}`, `exclusive site ${site}; already owned by layer ${owner}`);
  for (const { id, sites } of claims) {
    if (whole && id !== whole.id) clash(claims.indexOf(whole) === 0 ? id : whole.id, sites?.[0] ?? 0, claims.indexOf(whole) === 0 ? whole.id : claims[0].id);
    for (let index = 0; index < (sites?.length ?? 0); index++) {
      const owner = owners.get(sites![index]);
      if (owner !== undefined && owner !== id) clash(id, sites![index], owner);
      owners.set(sites![index], id);
    }
  }
}
/** Whether an array of the layer is read a frame at a time from a function or a Source, so its frames are not all here. */
function isLive({ description, resources }: BoundLayer): boolean {
  const { time } = description;
  if (!isFramed(time)) return false;
  let live = Object.keys(description.resources ?? {}).some(name => !resources.has(name));
  mapped(time.data, column => { live ||= typeof column === "function"; });
  return live;
}
