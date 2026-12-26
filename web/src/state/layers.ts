/** The mount's accepted layer descriptions, carried by its scene and transport. */
import { createStore } from "zustand/vanilla";
import { isReference } from "../engine/layers/binding";
import { LayerSet } from "../engine/layers/set";
import type { WireDescription } from "../engine/layers/schema";
import { contribute, LAYERS, propertyRefusal, settingValue, useContributed, valuesOf, writeContributed, type SettingsDeclaration } from "../feature/settings";
import type { Property } from "../feature/types";
import { paneSlot, paneStore, onDispose, bootValue, type Runtime } from "./runtime";
import { useScene } from "./store";
import { sitesOf } from "../document/sites";
import type { Source } from "../core/source-types";
import { SETTING_KEYS } from "../settings/schema";
import { pythonName } from "../settings/registry";
import { layerWait } from "./layer-wait";
import { sceneLayersFor } from "./scene-layers";
import { selectionOf } from "./selection";
import { pieceFetcher } from "./stream-fetch";

type Served = { token: string; urls: string[] };
/** The arrays of layers set after the page was opened, by the token they are served under. */
const servedLater = paneSlot((_runtime: Runtime) => new Map<string, ReturnType<typeof pieceFetcher>>());
export function serveLayers(runtime: Runtime, served: Served): void {
  const later = servedLater(runtime);
  if (!later.has(served.token)) later.set(served.token, pieceFetcher(served, runtime));
}
/** Where a layer's arrays are asked for: the mount's own Source, or the Python process that serves the page, which names an array of its own document by number and a later one by `<token>:<number>`. */
function sourceOf(runtime: Runtime, served?: Served): Source {
  const own = bootValue<Source>(runtime, "__CAVITAS_SOURCE__");
  if (own) return own;
  const opened = served && pieceFetcher(served, runtime);
  return {
    info: () => ({ randomAccess: true, latency: "lan" }),
    async read({ kind, id }, signal) {
      const [token, number] = id.includes(":") ? id.split(":") : [null, id];
      const bytes = await (token ? servedLater(runtime).get(token) : opened)?.(`${kind}/${number}`, signal);
      signal.throwIfAborted();
      return bytes ?? Promise.reject(Error(`layers: ${kind}/${id} did not arrive from the kernel; run its cell again`));
    },
  };
}

/** How long a setting rests before the scene's record of its layers says what it stands at: a drag is one record, not sixty. */
const REST_MS = 250;

/** The settings the layers carry themselves, those a row can show. */
function declarationsOf(set: LayerSet): SettingsDeclaration[] {
  const declared = new Map<string, SettingsDeclaration>();
  for (const { description } of set.entries.values()) {
    const { settings } = description;
    if (!settings || declared.has(settings.namespace)) continue;
    const properties: Record<string, Property> = {};
    for (const [name, schema] of Object.entries((settings.schema.properties ?? {}) as unknown as Record<string, Property>)) {
      const property = { ...schema, default: schema.default ?? settings.values[name] } as Property;
      if (typeof property.label === "string" && !propertyRefusal(property, property.default)) properties[name] = property;
    }
    declared.set(settings.namespace, { namespace: settings.namespace, title: "Layers", properties, values: settings.values });
  }
  return [...declared.values()];
}

export const layersFor = paneSlot((runtime: Runtime) => {
  const store = useScene.of(runtime);
  const report = (error: unknown) => { (bootValue<(error: unknown) => void>(runtime, "__CAVITAS_ERROR__") ?? console.error)(error); };
  let source: Source | undefined;
  const set = new LayerSet(() => {
    const document = store.getState().document;
    return { sites: sitesOf(document).length, frames: Math.max(document.frames?.count ?? 1, selectionOf(runtime)?.items.length ?? 1),
      source: source ??= sourceOf(runtime, document.layerSource), reservedSettings: SETTING_KEYS.map(pythonName), failed: report,
      setting: (namespace, name) => settingValue(runtime, namespace, name) };
  });
  set.subscribe(() => {
    const { document } = store.getState(), layers = set.descriptions(), held = document.layers ?? {};
    // A frame that arrived, or a setting that moved, is a new picture of the same layers.
    if (Object.keys(layers).length === Object.keys(held).length && Object.entries(layers).every(([id, description]) => held[id] === description)) return;
    contribute(runtime, LAYERS, declarationsOf(set));
    store.setState({ document: { ...document, layers } });
  });
  let resting: ReturnType<typeof setTimeout> | undefined;
  const stopSettings = useContributed.of(runtime).subscribe(({ settings }, { settings: before }) => {
    if (!set.entries.size || ![...settings].some(([key, { value }]) => before.has(key) && before.get(key)!.value !== value)) return;
    set.settingsChanged();
    clearTimeout(resting);
    // Whoever remembers the scene hears that its layers would now be saved otherwise.
    resting = setTimeout(() => store.setState(({ document }) => ({ document: { ...document } })), REST_MS);
  });
  layerWait(runtime).has = (frame, ahead) => set.has(frame, ahead);
  if (store.getState().document.layers) set.ready = set.replace(store.getState().document.layers!);
  void set.ready.catch(report);
  onDispose(runtime, () => { clearTimeout(resting); stopSettings(); set.dispose(); });
  return set;
});

/** The scene's layers as they are written beside it, their settings at the values on screen, or undefined with none; `most` leaves out a layer holding more bytes of arrays, and `wanted` those it says no to. */
export function savedLayers(runtime: Runtime, most?: number, wanted: (id: string) => boolean = () => true): Record<string, WireDescription> | undefined {
  const saved = layersFor(runtime).saved(most);
  for (const [id, layer] of Object.entries(saved)) {
    if (!wanted(id)) delete saved[id];
    else if (layer.settings) saved[id] = { ...layer, settings: { ...layer.settings, values: { ...layer.settings.values, ...valuesOf(runtime, layer.settings.namespace) } as typeof layer.settings.values } };
  }
  return Object.keys(saved).length ? saved : undefined;
}

/** One layer as the panel lists it. */
export interface ListedLayer {
  id: string;
  visible: boolean;
  /** The namespace of the settings it carries. */
  namespace?: string;
  /** The setting that shows and hides it, where it names one. */
  shownBy?: string;
}

/** The layers a viewer holds, for the panel; the same list until one of them comes, goes, shows or hides. */
export const useLayerList = paneStore((runtime) => {
  const set = layersFor(runtime);
  const list = (): ListedLayer[] => [...set.entries].map(([id, { description, value }]) => ({ id, visible: value(description.visible ?? true), namespace: description.settings?.namespace,
    ...(isReference(description.visible) ? { shownBy: `${description.settings?.namespace}.${description.visible.setting}` } : {}) }));
  const store = createStore<{ layers: readonly ListedLayer[] }>(() => ({ layers: list() }));
  set.subscribe(() => {
    const layers = list(), before = store.getState().layers;
    const same = layers.length === before.length && layers.every((layer, at) => layer.id === before[at].id && layer.visible === before[at].visible && layer.namespace === before[at].namespace);
    if (!same) store.setState({ layers });
  });
  return store;
});

/** Show or hide one layer: one worked out from the scene, or one by its own switch or by the setting it names for it. */
export async function showLayer(runtime: Runtime, id: string, visible: boolean): Promise<void> {
  const set = layersFor(runtime), description = set.entries.get(id)?.description;
  if (description && isReference(description.visible)) writeContributed(runtime, `${description.settings?.namespace}.${description.visible.setting}`, visible);
  else if (sceneLayersFor(runtime).ids().includes(id)) sceneLayersFor(runtime).show(id, visible);
  else if (!description) return;
  else await set.update(id, { engineApi: description.engineApi, visible });
}
