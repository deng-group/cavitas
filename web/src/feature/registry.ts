/**
 * The features of one viewer: each runs once, gets an `api` of its own, and leaves with everything it registered through it.
 */
import { ownShape } from "../lib/own-shape";
import { createStore } from "zustand/vanilla";
import * as shapes from "../engine/layers/shapes";
import type { LayerDescription, LayerPatch } from "../engine/layers/schema";
import { FEATURE_ID, layerPrefix, namespaceOf } from "../lib/feature-id";
import type { PanelPlace } from "../state/store";
import { bootValue, onDispose, paneStore, type Runtime } from "../state/runtime";
import { layersFor, type ListedLayer } from "../state/layers";
import { sceneLayersFor } from "../state/scene-layers";
import { clearNotice, notify, notifyFailure } from "../ui/Notice";
import { canCompute, compute } from "./compute";
import { eventsOf, FEATURE_EVENTS } from "./events";
import { isFitting, stopFitting, whileFits } from "./fits";
import { followShapes } from "./follow";
import { paceOf } from "./pace";
import { runOf } from "./run";
import { sceneAccess } from "./scene";
import { checkProperties, contribute, propertyRefusal, settingValue, startingAt, unknownStart, valuesOf, writeContributed } from "./settings";
import { agentAnswers, useWork } from "./surfaces";
import type { EventValues, Feature, FeatureApi, FeatureEvent, FeaturePage, FeatureSettings, Property } from "./types";
import { ui } from "./ui";
import type { TileName } from "./tile-names";
import { ENGINE_API, satisfies } from "./version";

export interface Command {
  title: string;
  run(): Promise<void>;
}

/** What one feature has put into its viewer, for the panel to draw. */
export interface ActiveFeature {
  id: string;
  name: string;
  icon?: string;
  /** The tile it had before it was a feature, for one built in. */
  tile?: TileName;
  namespace: string;
  commands: readonly Command[];
  /** The element `panel(mount)` draws into, made the first time its page is opened. */
  element: (() => HTMLElement) | null;
  /** The page it draws itself, in place of the rows. */
  page: FeaturePage | null;
  /** How its own code makes the viewer slow, once it has (`pace.ts`). */
  slow?: string;
}

export const useFeatures = paneStore((runtime) => {
  onDispose(runtime, () => { for (const release of releases.get(runtime)?.values() ?? []) release(); });
  return createStore<{ features: readonly ActiveFeature[] }>(() => ({ features: [] }));
});

/** Where a feature's page stands: under its id, or the name its tile has always had. */
export const placeOf = ({ id, tile }: Pick<ActiveFeature, "id" | "tile">): PanelPlace => tile ?? `feature:${id}`;

/** How each active feature is taken away. */
const releases = new WeakMap<Runtime, Map<string, () => void>>();
/** Those whose layers are still being taken away: the same feature starts again once they are gone. */
const leaving = new WeakMap<Runtime, Map<string, Promise<void>>>();

/** The layers no running feature drew. */
export function plainLayers(layers: readonly ListedLayer[], features: readonly ActiveFeature[]): ListedLayer[] {
  return layers.filter(({ id }) => !features.some((feature) => id.startsWith(layerPrefix(feature.id))));
}

/** Who else hears what goes wrong in a feature: the page of one that is being written tells whoever serves it. */
export const troubleTold = new Set<(id: string, sentence: string) => void>();

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function report(runtime: Runtime, error: Error): void {
  const told = bootValue<(error: unknown) => void>(runtime, "__CAVITAS_ERROR__");
  if (told) told(error);
  else console.error(error);
}

/** Refuse a feature this build cannot run, naming what it lacks. */
export function checkFeature(feature: Feature): void {
  const { id, name, engineApi, activate } = feature ?? {};
  if (typeof id !== "string" || !FEATURE_ID.test(id) || id.length > 100) throw new Error(`cavitas: a feature's id is a reversed domain name such as org.example.paths, not ${JSON.stringify(id)}`);
  if (typeof name !== "string" || !name.trim()) throw new Error(`cavitas: feature ${id} has no name`);
  if (typeof activate !== "function") throw new Error(`cavitas: ${name} (${id}) has no activate(api)`);
  const fits = typeof engineApi === "string" ? satisfies(engineApi) : null;
  if (fits === null) throw new Error(`cavitas: ${name} (${id}) must say which engineApi it needs, as a range such as ">=0.2 <0.3", not ${JSON.stringify(engineApi)}`);
  if (!fits) throw new Error(`cavitas: ${name} (${id}) requires engineApi ${engineApi}; running engineApi is ${ENGINE_API}`);
}

export { layerPrefix, namespaceOf };
export const isRunning = (runtime: Runtime, id: string): boolean => (releases.get(runtime)?.has(id) ?? false) || isFitting(runtime, id);

export async function addFeature(runtime: Runtime, feature: Feature, tile?: TileName): Promise<void> {
  checkFeature(feature);
  const { id, name } = feature;
  if (isRunning(runtime, id)) throw new Error(`cavitas: ${name} (${id}) is already running here`);
  if (!feature.fits) return runFeature(runtime, feature, tile);
  await whileFits(runtime, feature, () => runFeature(runtime, feature, tile), () => endFeature(runtime, id));
}

async function runFeature(runtime: Runtime, feature: Feature, tile?: TileName): Promise<void> {
  const { id, name } = feature;
  const store = useFeatures.of(runtime), layers = layersFor(runtime), prefix = layerPrefix(id), namespace = namespaceOf(id);
  const ended = new AbortController();
  const stops: (() => void)[] = [];
  const said = new Set<string>(), worked = new Set<string>();
  let active: ActiveFeature = { id, name, icon: feature.icon, tile, namespace, commands: [], element: null, page: null };
  const show = (values: Partial<ActiveFeature>) => {
    const before = active;
    active = { ...active, ...values };
    store.setState(({ features }) => ({ features: features.map((each) => (each === before ? active : each)) }));
  };
  const failure = (where: string, error: unknown) => new Error(`cavitas: ${name} (${id}) failed in ${where}: ${message(error)}`, { cause: error });
  /** Say a failure by the feature's name, once for each way it fails, and carry on. */
  const failed = (where: string, error: unknown): void => {
    const told = failure(where, error);
    if (ended.signal.aborted || said.has(told.message)) return;
    said.add(told.message);
    report(runtime, told);
    for (const tell of troubleTold) tell(id, told.message);
  };
  /** Say on the page too that a setting does not stand where the scene asks: whoever asked wrote it in Python, not in the page. */
  const unset = (sentence: string): void => {
    failed("its settings", new Error(sentence));
    notifyFailure(`${name}: ${sentence}`, runtime);
  };
  const pace = paceOf((sentence) => {
    const told = `cavitas: ${name} (${id}) is slow: ${sentence}`;
    show({ slow: `${name} is slow: ${sentence}` });
    console.warn(told);
    for (const tell of troubleTold) tell(id, told);
  });
  const guarded = async (where: string, work: () => unknown): Promise<boolean> => {
    try {
      await work();
      return true;
    } catch (error) {
      failed(where, error);
      return false;
    }
  };
  const standing = () => { if (ended.signal.aborted) throw new Error(`cavitas: ${name} (${id}) has been removed`); };

  const properties: Record<string, Property> = {};
  const contribution = (): Pick<LayerDescription, "settings"> => {
    if (!Object.keys(properties).length) return {};
    const declared = Object.entries(properties).map(([key, property]) => [key, { ...property, help: property.help ?? "", scope: "figure", place: "scene" }]);
    return { settings: { namespace, schema: { type: "object", properties: Object.fromEntries(declared) }, values: valuesOf(runtime, namespace) } as LayerDescription["settings"] };
  };

  /** A layer's description with the feature's settings. Hidden with its eye, a layer drawn anew stays hidden. */
  const dressed = (layer: string, description: LayerDescription): LayerDescription => {
    const hidden = description.visible === undefined && layers.entries.get(layer)?.description.visible === false;
    return { ...description, ...contribution(), ...(hidden ? { visible: false } : {}) };
  };

  const api: FeatureApi = {
    shapes,
    layers: {
      async set(layer, description) {
        standing();
        pace.set(layer);
        await layers.set(prefix + layer, dressed(prefix + layer, description));
      },
      async update(layer, patch) {
        standing();
        const engineApi = layers.entries.get(prefix + layer)?.description.engineApi;
        await layers.update(prefix + layer, { ...(engineApi ? { engineApi } : {}), ...patch } as LayerPatch);
      },
      async remove(layer) {
        standing();
        await layers.remove(prefix + layer);
      },
      follow(layer, describe) {
        standing();
        const id = prefix + layer, drawn = sceneLayersFor(runtime);
        drawn.set(id, (inputs) => pace.timed(`the function of its layer ${layer}`, () => describe(inputs)));
        stops.push(followShapes(runtime, id, (shapes) => dressed(id, shapes), (error) => failed(`its layer ${layer}`, error)), () => drawn.remove(id));
        return () => drawn.refresh(id);
      },
    },
    run: runOf(runtime),
    settings(declared) {
      standing();
      checkProperties(declared);
      Object.assign(properties, declared);
      const start = startingAt(runtime, namespace, properties);
      contribute(runtime, prefix, [{ namespace, title: name, properties: { ...properties }, values: start }]);
      for (const [key, value] of Object.entries(start)) {
        const refused = declared[key] && propertyRefusal(declared[key], value);
        if (refused) unset(`${key} takes ${refused}, not ${JSON.stringify(value)}`);
      }
      const references: Record<string, unknown> = {};
      for (const key of Object.keys(declared)) {
        // `value` is no part of the reference a layer carries: only `setting` is enumerated.
        references[key] = Object.defineProperty(ownShape<{ setting: string }>({ setting: key }), "value", {
          get: () => settingValue(runtime, namespace, key),
          set: (value: unknown) => {
            standing();
            const refused = writeContributed(runtime, `${namespace}.${key}`, value);
            if (refused) throw new Error(`settings.${key}: expected ${refused}, not ${JSON.stringify(value)}`);
          },
        });
      }
      return references as FeatureSettings<typeof declared>;
    },
    scene: sceneAccess(runtime, stops),
    ui,
    working(name, work) {
      if (work) standing();
      const key = prefix + name;
      const show = (now: typeof work) => useWork.of(runtime).setState(({ works }) => {
        if (!now && !works.has(key)) return {};
        const next = new Map(works);
        if (now) next.set(key, now);
        else next.delete(key);
        return { works: next };
      });
      if (work && !worked.has(key)) {
        worked.add(key);
        stops.push(() => show(null));
      }
      show(work);
    },
    notice(message, { failed = false } = {}) {
      if (message === null) clearNotice(id, runtime);
      else if (failed) notifyFailure(message, runtime);
      else notify(message, id, runtime);
    },
    agent(answers) {
      standing();
      const all = agentAnswers(runtime);
      all.add(answers);
      stops.push(() => all.delete(answers));
    },
    canCompute: () => canCompute(runtime),
    panel(page) {
      standing();
      if (typeof page !== "function") {
        show({ page });
        return;
      }
      const mount = page;
      let element: HTMLElement | undefined;
      stops.push(() => element?.remove());
      show({
        element: () => {
          if (element) return element;
          element = document.createElement("div");
          element.dataset.feature = id;
          void guarded("its panel", () => mount(element!));
          return element;
        },
      });
    },
    command(title, run) {
      standing();
      const command: Command = {
        title,
        run: async () => { if (!(await guarded(`"${title}"`, run))) notifyFailure(`${name}: ${title} failed`, runtime); },
      };
      show({ commands: [...active.commands.filter((each) => each.title !== title), command] });
    },
    on<E extends FeatureEvent>(event: E, handler: (value: EventValues[E]) => void) {
      standing();
      if (!FEATURE_EVENTS.includes(event)) throw new Error(`on: expected one of the events ${FEATURE_EVENTS.join(", ")}, not ${JSON.stringify(event)}`);
      stops.push(eventsOf(runtime).on(event, (value) => {
        const own = ownValue(event, value, prefix, `${namespace}.`);
        if (own !== undefined) void guarded(`its ${event} handler`, () => pace.timed(`its ${event} handler`, () => handler(own)));
      }));
    },
    async compute(command, parameters, options = {}) {
      standing();
      return compute(runtime, feature, command, parameters, options, ended.signal);
    },
  };

  const release = (): void => {
    ended.abort(new DOMException(`${name} was removed`, "AbortError"));
    for (const stop of stops.splice(0)) stop();
    contribute(runtime, prefix, []);
    releases.get(runtime)?.delete(id);
    store.setState(({ features }) => ({ features: features.filter((each) => each !== active) }));
  };
  if (!releases.has(runtime)) releases.set(runtime, new Map());
  releases.get(runtime)!.set(id, release);
  store.setState(({ features }) => ({ features: [...features, active] }));
  try {
    const before = leaving.get(runtime)?.get(id);
    if (before) {
      await before;
      if (ended.signal.aborted) return;
    }
    await feature.activate(api);
    const refused = unknownStart(runtime, namespace);
    if (refused) unset(refused);
  } catch (error) {
    if (ended.signal.aborted) return;
    await endFeature(runtime, id);
    throw failure("activate", error);
  }
}

/** What an event says in a feature's own names: its layers and its settings as it called them; undefined for a setting that is not its own. */
function ownValue<E extends FeatureEvent>(event: E, value: EventValues[E], prefix: string, namespace: string): EventValues[E] | undefined {
  if (event === "setting") {
    const { name, value: now } = value as EventValues["setting"];
    return name.startsWith(namespace) ? { name: name.slice(namespace.length), value: now } as EventValues[E] : undefined;
  }
  const hit = value as EventValues["click"];
  if ((event === "click" || event === "hover") && hit?.kind === "piece" && hit.layer.startsWith(prefix)) return { ...hit, layer: hit.layer.slice(prefix.length) } as EventValues[E];
  return value;
}

/** Take a feature away with everything it registered; nothing happens where it is not running. */
export async function removeFeature(runtime: Runtime, id: string): Promise<void> {
  stopFitting(runtime, id);
  await endFeature(runtime, id);
}

async function endFeature(runtime: Runtime, id: string): Promise<void> {
  const release = releases.get(runtime)?.get(id);
  if (!release) return;
  release();
  const layers = layersFor(runtime), prefix = layerPrefix(id);
  const gone = (async () => {
    await layers.settled();
    await Promise.all([...layers.entries.keys()].filter((layer) => layer.startsWith(prefix)).map((layer) => layers.remove(layer)));
  })();
  if (!leaving.has(runtime)) leaving.set(runtime, new Map());
  leaving.get(runtime)!.set(id, gone);
  try {
    await gone;
  } finally {
    if (leaving.get(runtime)!.get(id) === gone) leaving.get(runtime)!.delete(id);
  }
}

/** Run the features a viewer was opened with; one that cannot run is said by name and the others go on. */
export function startFeatures(runtime: Runtime): void {
  for (const feature of bootValue<readonly Feature[]>(runtime, "__CAVITAS_FEATURES__") ?? []) {
    if (isRunning(runtime, feature?.id)) continue;
    void addFeature(runtime, feature).catch((error: Error) => {
      report(runtime, error);
      notifyFailure(error.message.replace(/^cavitas: /, ""), runtime);
    });
  }
}
