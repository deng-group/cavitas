import type { Runtime } from "../state/runtime";
import { SettingsSchema, type Settings } from "../settings/schema";
import { useScene } from "../state/store";
import { pythonKeywords, type PythonKeyword } from "../state/python-surface";
import { propertyRefusal, useContributed, writeContributed } from "../feature/settings";
import type { Property } from "../feature/types";
import { currentViewerHandle } from "../viewer/handle";

/**
 * Every typed keyword `cavitas.View` takes, applied to a scene on the page (`spec/agent/channel.md`).
 *
 * This is the one route an agent, Python and the app share: `view.set {options}` names keywords exactly as
 * `View(**options)` does, and each lands on the setter the panel's own control calls, so anything a hand can set
 * an agent can set, by the same name. A keyword or value that does not fit is refused by name, never dropped.
 */

export type Applied = { applied: string[] } | { error: string; fix: string };

let byName: Map<string, PythonKeyword> | null = null;
/** The registry by Python name, read once. A setting has one keyword (`spec/panel/python-parameters.md`). */
export function keywordsByName(): Map<string, PythonKeyword> {
  if (byName) return byName;
  byName = new Map(pythonKeywords().map((keyword) => [keyword.python, keyword]));
  return byName;
}

/** The Python name of a setting given by its browser key, so a refusal can name the keyword that was meant. */
function pythonNameOf(key: string): string | undefined {
  return pythonKeywords().find((keyword) => keyword.key === key)?.python;
}

const LIST = "view.agent.keywords() in Python, `cavitas keywords`, or `cavitas-app keywords`";
const refuse = (error: string, fix = `${LIST}: every keyword, its type and help`): Applied => ({ error, fix });

/** Apply `options`, all or none: every keyword is checked before any is applied. */
export function applyKeywords(runtime: Runtime, options: Record<string, unknown>): Applied {
  const known = keywordsByName();
  const store = useScene.of(runtime);
  const handle = currentViewerHandle(runtime);
  const settings: Record<string, unknown> = {};
  const later: (() => void)[] = [];
  const contributed = new Map([...useContributed.of(runtime).getState().settings.values()].map((setting) => [setting.python, setting]));
  for (const [name, value] of Object.entries(options)) {
    const declared = contributed.get(name);
    if (declared) {
      const refused = propertyRefusal(declared.property, value);
      if (refused) return refuse(`${name} takes ${refused}; ${JSON.stringify(value)} is not one`);
      later.push(() => writeContributed(runtime, declared.key, value));
      continue;
    }
    // `title` is View's own parameter rather than a registry keyword, and the page can still set it.
    const keyword = known.get(name) ?? (name === "title" ? ({ python: "title", kind: "scene" } as PythonKeyword) : undefined);
    if (!keyword) {
      const meant = pythonNameOf(name);
      return meant ? refuse(`${name} is the browser's name for a setting; its keyword is ${meant}`, `${meant}=…`) : refuse(`no keyword is called ${name}`);
    }
    if (keyword.kind === "setting") {
      const key = keyword.key as keyof Settings;
      const parsed = SettingsSchema.shape[key].safeParse(value);
      if (!parsed.success) return refuse(`${keyword.python} takes ${keyword.annotation}; ${JSON.stringify(value)} is not one: ${parsed.error.issues[0]?.message}`);
      settings[key] = parsed.data;
      continue;
    }
    const step = sceneStep(runtime, keyword.python, value, handle);
    if (typeof step === "string") return refuse(step);
    later.push(step);
  }
  if (Object.keys(settings).length) store.getState().patch(settings as Partial<Settings>);
  for (const step of later) step();
  return { applied: Object.keys(options) };
}

const triple = (value: unknown): value is [number, number, number] =>
  Array.isArray(value) && value.length === 3 && value.every((item) => typeof item === "number" && Number.isFinite(item));

/** The step a scene or camera keyword takes, or why its value does not fit. */
function sceneStep(runtime: Runtime, name: string, value: unknown, handle: ReturnType<typeof currentViewerHandle>): (() => void) | string {
  const store = useScene.of(runtime);
  const state = store.getState();
  switch (name) {
    case "camera_angles":
    case "camera_offset":
      if (!triple(value)) return `${name} takes three numbers`;
      return () => handle?.setCamera(name === "camera_angles" ? { angles: value } : { offset: value });
    case "camera_zoom":
      if (typeof value !== "number" || !(value > 0)) return "camera_zoom takes a positive number";
      return () => handle?.setCamera({ zoom: value });
    case "camera_view":
      if (!["x", "y", "z", "iso"].includes(value as string)) return 'camera_view takes "x", "y", "z" or "iso"';
      return () => handle?.preset(value as Parameters<NonNullable<typeof handle>["preset"]>[0]);
    case "camera_fit":
      if (value !== "all" && value !== "central") return 'camera_fit takes "all" or "central"';
      return () => handle?.fit(value === "central");
    case "title":
      if (typeof value !== "string") return "title takes a string";
      return () => store.setState({ title: value });
    case "cavity_overrides": {
      if (!value || typeof value !== "object") return "cavity_overrides takes a mapping of family or cavity label to {color, opacity, hidden}";
      const labels = new Set(state.document.cavities.flatMap((cavity) => [cavity.label, cavity.label?.replace(/\d+$/, "")]));
      const unknown = Object.keys(value).filter((label) => !labels.has(label));
      if (unknown.length) return `this scene has no cavity or family ${unknown.join(", ")}; it has ${[...labels].filter(Boolean).join(", ") || "none"}`;
      return () => { for (const [label, override] of Object.entries(value)) state.setOverride(label, override as object); };
    }
    case "poses": {
      if (!value || typeof value !== "object") return "poses takes a mapping of cavity label to {angles, shift}";
      const guests = new Set(state.document.guests.map((guest) => guest.label));
      const unknown = Object.keys(value).filter((label) => !guests.has(label));
      if (unknown.length) return `this scene has no guest in ${unknown.join(", ")}; guests sit in ${[...guests].join(", ") || "none"}`;
      return () => { for (const [label, pose] of Object.entries(value)) state.setPose(label, pose as object); };
    }
    case "cavity_tolerance": {
      const ladder = (state.document.grouping?.rungs ?? []).map((rung) => rung.symprec);
      const place = ladder.findIndex((symprec) => Math.abs(symprec - (value as number)) < 1e-9);
      if (place < 0) return `cavity_tolerance takes one of the measured tolerances ${ladder.join(", ") || "(none: this scene has no grouping)"}`;
      return () => state.setRung(place);
    }
    default:
      return `${name} cannot be set on a page that is already open; pass it to View(...)`;
  }
}

/** The keyword list an agent reads to know what it may set, the settings of this view's features and layers included. */
export function keywordList(runtime: Runtime): PythonKeyword[] {
  return [...pythonKeywords(), ...[...useContributed.of(runtime).getState().settings.values()].map(({ python, key, property, definition }): PythonKeyword => ({
    python, key, kind: "setting", label: definition.label, help: definition.help, app: definition.app,
    annotation: annotationOf(property), default: property.default,
  }))];
}

function annotationOf(property: Property): string {
  if (property.type === "string" && property.enum) return `Literal[${property.enum.map((choice) => JSON.stringify(choice)).join(", ")}]`;
  return { number: "float", integer: "int", boolean: "bool", string: "str" }[property.type];
}
