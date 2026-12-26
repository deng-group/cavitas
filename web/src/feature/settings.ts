/**
 * The settings features and layers declare, kept beside the viewer's own (`spec/settings/component.md`).
 *
 * Each viewer has its own. A namespace may be declared by a feature and by the layers it drew; it stands while any of
 * them does, and its values with it. Rows, search, widgets, Python keywords and agent options read it from here.
 */
import { createStore } from "zustand/vanilla";
import type { SettingDefinition } from "../settings/registry";
import { onDispose, paneSlot, paneStore, type Runtime } from "../state/runtime";
import { recalledSettings, useScene } from "../state/store";
import { namespaceOf } from "../lib/feature-id";
import type { Property } from "./types";

export interface ContributedSetting {
  /** `<namespace>.<name>`, as a widget and a row name it. */
  key: string;
  namespace: string;
  name: string;
  /** Its Python keyword and agent option. */
  python: string;
  property: Property;
  definition: SettingDefinition;
  value: unknown;
}

export interface SettingsDeclaration {
  namespace: string;
  /** What the settings belong to, said where they stand among others. */
  title: string;
  properties: Record<string, Property>;
  /** Where the settings start, for those not at their default. */
  values?: Record<string, unknown>;
}

interface ContributedState {
  settings: ReadonlyMap<string, ContributedSetting>;
}

export const useContributed = paneStore(() => createStore<ContributedState>(() => ({ settings: new Map() })));

const NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

/** The setting's one Python keyword: its namespace and name joined, in snake case. */
export function contributedKeyword(key: string): string {
  return key.replaceAll(".", "_").replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

/** Why `value` does not fit `property`, or null when it does. */
export function propertyRefusal(property: Property, value: unknown): string | null {
  switch (property.type) {
    case "boolean":
      return typeof value === "boolean" ? null : "true or false";
    case "string":
      if (property.enum) return property.enum.includes(value as string) ? null : property.enum.map((choice) => JSON.stringify(choice)).join(" | ");
      if (property.format === "color") return COLOR.test(String(value)) ? null : "a colour written #rrggbb";
      return typeof value === "string" ? null : "text";
    case "number":
    case "integer": {
      const { minimum = -Infinity, maximum = Infinity } = property;
      const fits = typeof value === "number" && Number.isFinite(value) && (property.type === "number" || Number.isInteger(value)) && value >= minimum && value <= maximum;
      if (fits) return null;
      const range = Number.isFinite(minimum) && Number.isFinite(maximum) ? ` from ${minimum} to ${maximum}`
        : Number.isFinite(minimum) ? ` of at least ${minimum}` : Number.isFinite(maximum) ? ` of at most ${maximum}` : "";
      return `${property.type === "integer" ? "a whole number" : "a number"}${range}`;
    }
    default:
      return "a property of type number, integer, boolean or string";
  }
}

const MEMBERS: Record<Property["type"], readonly string[]> = {
  number: ["minimum", "maximum", "step"],
  integer: ["minimum", "maximum", "step"],
  boolean: ["drawing"],
  string: ["enum", "labels", "format"],
};

/** Refuse a declaration that could not be drawn as a row, naming the property, what it should be and what it is. */
export function checkProperties(properties: Record<string, Property>): void {
  for (const [name, property] of Object.entries(properties)) {
    if (!NAME.test(name)) throw new Error(`settings.${name}: expected a name of letters, digits and underscores`);
    const { type, minimum, maximum } = (property ?? {}) as { type: Property["type"]; minimum?: number; maximum?: number };
    if (!MEMBERS[type]) throw new Error(`settings.${name}.type: expected one of ${Object.keys(MEMBERS).join(", ")}, not ${JSON.stringify(type)}`);
    const takes = ["type", "default", "label", "help", ...MEMBERS[type]], other = Object.keys(property).find((member) => !takes.includes(member));
    if (other) throw new Error(`settings.${name}.${other}: expected one of what a setting of type ${type} takes: ${takes.join(", ")}`);
    if (typeof property.label !== "string" || !property.label) throw new Error(`settings.${name}.label: expected the words its row shows, not ${JSON.stringify(property.label)}`);
    if (minimum !== undefined && maximum !== undefined && !(minimum <= maximum)) throw new Error(`settings.${name}: expected a minimum below the maximum, not ${minimum} and ${maximum}`);
    const refused = propertyRefusal(property, property.default);
    if (refused) throw new Error(`settings.${name}.default: expected ${refused}, not ${JSON.stringify(property.default)}`);
  }
}

function definitionOf(property: Property, title: string): SettingDefinition {
  const row = { label: property.label, help: property.help ?? "", app: title, keywords: [], ariaLabel: property.label };
  if (property.type === "boolean") return { ...row, kind: "toggle" };
  if (property.type === "string") return { ...row, kind: property.enum ? "choice" : property.format === "color" ? "colour" : "text" };
  const whole = property.type === "integer";
  return { ...row, kind: "slider", min: property.minimum, max: property.maximum, step: property.step ?? (whole ? 1 : 0.01), decimals: whole ? 0 : 2 };
}

/** The owner every layer's own settings stand under; a feature's declaration of the same namespace comes before it. */
export const LAYERS = "layers";

const held = paneSlot(() => ({
  owners: new Map<string, readonly SettingsDeclaration[]>(),
  /** The starting values each owner last gave a namespace, so only ones it changes replace what a hand set. */
  given: new Map<string, string>(),
}));

/** Say everything `owner` declares, in place of what it declared before; an empty list takes it all away. */
export function contribute(runtime: Runtime, owner: string, declarations: readonly SettingsDeclaration[]): void {
  const { owners, given } = held(runtime);
  if (declarations.length) owners.set(owner, declarations);
  else owners.delete(owner);
  const store = useContributed.of(runtime);
  const before = store.getState().settings;
  const settings = new Map<string, ContributedSetting>();
  const gave = new Map<string, string>();
  const ordered = [...owners].sort(([a], [b]) => Number(a === LAYERS) - Number(b === LAYERS));
  for (const [from, listed] of ordered) for (const { namespace, title, properties, values = {} } of listed) {
    const place = `${from} ${namespace}`, said = JSON.stringify(values);
    const news = given.get(place) !== said;
    gave.set(place, said);
    for (const [name, property] of Object.entries(properties)) {
      const key = `${namespace}.${name}`;
      if (settings.has(key)) continue;
      const standing = before.get(key);
      const value = [news ? values[name] : undefined, standing?.value].find((start) => start !== undefined && !propertyRefusal(property, start)) ?? property.default;
      const same = standing?.value === value && standing.definition.app === title && JSON.stringify(standing.property) === JSON.stringify(property);
      settings.set(key, same ? standing : { key, namespace, name, python: contributedKeyword(key), property, definition: definitionOf(property, title), value });
    }
  }
  given.clear();
  for (const [place, said] of gave) given.set(place, said);
  if (settings.size !== before.size || [...settings].some(([key, setting]) => before.get(key) !== setting)) store.setState({ settings });
}

/** Where the settings of features stand in this scene, for those not at their default: what it opened with, and what was set since. */
export function savedSettings(runtime: Runtime): Record<string, Record<string, unknown>> {
  const saved: Record<string, Record<string, unknown>> = {};
  for (const [id, values] of Object.entries(useScene.of(runtime).getState().document.featureSettings ?? {})) saved[namespaceOf(id)] = { ...saved[namespaceOf(id)], ...values };
  return saved;
}

/** Where the scene has the settings a feature declares, each asked for by its name or as its Python keyword ends. */
export function startingAt(runtime: Runtime, namespace: string, declared: Record<string, Property>): Record<string, unknown> {
  const saved = savedSettings(runtime)[namespace] ?? {}, start: Record<string, unknown> = {};
  for (const name of Object.keys(declared)) {
    const value = saved[name] ?? saved[contributedKeyword(name)];
    if (value !== undefined) start[name] = value;
  }
  return start;
}

/** What to say of a setting the scene asks for that a feature, once it has started, does not have; null where it has them all, or where this browser remembers one an earlier version had. */
export function unknownStart(runtime: Runtime, namespace: string): string | null {
  const given = useScene.of(runtime).getState().document.featureSettings;
  if (!given || recalledSettings.has(given)) return null;
  const has = [...useContributed.of(runtime).getState().settings.values()].filter((setting) => setting.namespace === namespace).map(({ name }) => name);
  const unknown = Object.keys(savedSettings(runtime)[namespace] ?? {}).find((name) => !has.some((own) => own === name || contributedKeyword(own) === name));
  return unknown === undefined ? null : `there is no setting ${JSON.stringify(unknown)}; there ${has.length ? `are ${has.join(", ")}` : "are none"}`;
}

/** A contributed setting by any name it goes by: `<id>.<name>` with the id as it is written or as a namespace, or its Python keyword. */
export function contributedNamed(runtime: Runtime, name: string): ContributedSetting | undefined {
  const { settings } = useContributed.of(runtime).getState(), at = name.lastIndexOf(".");
  return settings.get(`${namespaceOf(name.slice(0, Math.max(0, at)))}.${name.slice(at + 1)}`) ?? [...settings.values()].find(({ python }) => python === name);
}

/** How long a setting rests before the scene's record says what it stands at: a drag is one record, not sixty. */
const REST_MS = 250;
const resting = paneSlot((runtime: Runtime) => {
  const changed = new Map<string, ContributedSetting>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDispose(runtime, () => clearTimeout(timer));
  const record = () => {
    const saved = { ...savedSettings(runtime) };
    for (const { namespace, name, property } of changed.values()) {
      const value = settingValue(runtime, namespace, name), own = { ...saved[namespace] };
      delete own[contributedKeyword(name)];
      if (value === undefined || value === property.default) delete own[name];
      else own[name] = value;
      if (Object.keys(own).length) saved[namespace] = own;
      else delete saved[namespace];
    }
    changed.clear();
    const held = useScene.of(runtime).getState().document.featureSettings;
    if (held && recalledSettings.has(held)) recalledSettings.add(saved);
    useScene.of(runtime).setState(({ document }) => ({ document: { ...document, featureSettings: Object.keys(saved).length ? saved : undefined } }));
  };
  return (setting: ContributedSetting) => {
    changed.set(setting.key, setting);
    clearTimeout(timer);
    timer = setTimeout(record, REST_MS);
  };
});

/** Set one contributed setting; answers what was expected instead when the value does not fit, and null when it was taken. */
export function writeContributed(runtime: Runtime, key: string, value: unknown): string | null {
  const store = useContributed.of(runtime);
  const { settings } = store.getState();
  const setting = settings.get(key);
  if (!setting) return "a setting that is declared";
  const refused = propertyRefusal(setting.property, value);
  if (refused) return refused;
  if (setting.value === value) return null;
  store.setState({ settings: new Map(settings).set(key, { ...setting, value }) });
  // A layer carries its own settings' values; a feature's are written with the scene.
  const ofFeature = [...held(runtime).owners].some(([owner, listed]) => owner !== LAYERS && listed.some(({ namespace }) => namespace === setting.namespace));
  if (ofFeature) resting(runtime)(setting);
  return null;
}

/** What a setting named inside a layer stands at; undefined for one nobody declared. */
export function settingValue(runtime: Runtime, namespace: string, name: string): unknown {
  return useContributed.of(runtime).getState().settings.get(`${namespace}.${name}`)?.value;
}

/** Every value of a namespace, by name. */
export function valuesOf(runtime: Runtime, namespace: string): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const setting of useContributed.of(runtime).getState().settings.values()) if (setting.namespace === namespace) values[setting.name] = setting.value;
  return values;
}

export function matchingContributed(settings: ReadonlyMap<string, ContributedSetting>, query: string): ContributedSetting[] {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return [...settings.values()].filter(({ name, definition }) => {
    const text = `${name} ${definition.label} ${definition.help} ${definition.app}`.toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}
