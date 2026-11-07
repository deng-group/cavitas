import { useState } from "react";
import { z } from "zod";
import { SettingsSchema, type Settings } from "../../settings/schema";
import { useScene } from "../../state/store";
import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import { NumberField } from "../../ui/NumberField";
import { Segmented, Toggle } from "../../ui/controls";

interface Shape {
  type?: string; default?: unknown; enum?: string[]; anyOf?: Shape[]; properties?: Record<string, Shape>;
  prefixItems?: Shape[]; items?: Shape; minimum?: number; maximum?: number;
}
const fields = z.toJSONSchema(SettingsSchema, { io: "input" }).properties as Record<keyof Settings, Shape>;
const defaults = SettingsSchema.parse({});
const pretty = (name: string) => name.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (char) => char.toUpperCase());
function initial(shape: Shape): unknown {
  if (shape.default !== undefined && shape.default !== null) return structuredClone(shape.default);
  if (shape.anyOf) return initial(shape.anyOf.find((entry) => entry.type !== "null")!);
  if (shape.enum) return shape.enum[0];
  if (shape.type === "object") return Object.fromEntries(Object.entries(shape.properties ?? {}).map(([key, value]) => [key, initial(value)]));
  if (shape.type === "array") return (shape.prefixItems ?? []).map(initial);
  if (shape.type === "boolean") return false;
  if (shape.type === "number" || shape.type === "integer") return Math.max(0, shape.minimum ?? 0);
  return "";
}

/** Compound settings retain their typed fields; no JSON needs to be edited. */
export function StructuredControl({ settingKey }: { settingKey: keyof Settings }) {
  const runtime = useRuntime();
  const value = useScene((state) => state.settings[settingKey]);
  const definition: SettingDefinition = SETTINGS_REGISTRY[settingKey];
  const field = fields[settingKey];
  const nullable = field.anyOf?.some((entry) => entry.type === "null");
  const shape = field.anyOf?.find((entry) => entry.type !== "null") ?? field;
  const [expanded, setExpanded] = useState(false);
  const set = (next: unknown) => writeSetting(runtime, settingKey, next);
  if (nullable && value === null) return <button type="button" className="setting-inherit"
    aria-label={`Set ${definition.ariaLabel} explicitly`} onClick={() => set(initial(shape))}>Auto</button>;
  return <div className="setting-composite" data-expanded={expanded}>
    <div className="flex items-center justify-end gap-2">
      {nullable && <button type="button" className="setting-inherit" aria-label={`Let ${definition.ariaLabel} follow its default`} onClick={() => set(null)}>Auto</button>}
      <button type="button" className="setting-inherit" aria-expanded={expanded}
        aria-label={`Edit ${definition.ariaLabel}`} onClick={() => setExpanded(!expanded)}>{expanded ? "Close" : "Edit"}</button>
    </div>
    {expanded && <div className="setting-fields">
      <Fields shape={shape} value={value} fallback={defaults[settingKey]} set={set} definition={definition} />
    </div>}
  </div>;
}

function Fields({ shape: declared, value, fallback, set, definition, path = "" }: {
  shape: Shape; value: unknown; fallback: unknown; set(value: unknown): void; definition: SettingDefinition; path?: string;
}) {
  const shape = declared.anyOf?.find((entry) => entry.type === (Array.isArray(value) ? "array" : typeof value)) ?? declared;
  if (value !== null && typeof value === "object") {
    const entries = Array.isArray(value) ? value.map((v, index) => [String(index), v] as const) : Object.entries(value);
    return <>{entries.map(([key, child]) => {
      const childPath = path ? `${path}.${key}` : key;
      const childShape = Array.isArray(value) ? shape.prefixItems?.[Number(key)] ?? shape.items ?? {} : shape.properties?.[key] ?? {};
      const base = fallback && typeof fallback === "object" ? (fallback as Record<string, unknown>)[key] : childShape.default;
      return <Fields key={key} shape={childShape} value={child} fallback={base} path={childPath} definition={definition}
        set={(next) => set(Array.isArray(value) ? value.map((v, i) => i === Number(key) ? next : v) : { ...value, [key]: next })} />;
    })}</>;
  }
  const member = definition.members?.[path];
  const label = member?.label ?? path.split(".").map(pretty).join(" · ");
  const aria = member?.ariaLabel ?? `${definition.ariaLabel}: ${label}`;
  const changed = JSON.stringify(value) !== JSON.stringify(fallback);
  return <div className="setting-field" data-changed={changed}>
    <span className="setting-label">{label}{changed && <span className="sr-only">Changed from default</span>}</span>
    <div className="setting-control">
      {typeof value === "boolean" ? <Toggle checked={value} onChange={set} ariaLabel={aria} />
        : typeof value === "number" ? <NumberField value={value} onChange={set} min={shape.minimum} max={shape.maximum}
          decimals={shape.type === "integer" ? 0 : 2} ariaLabel={aria} className="w-20 text-right" />
        : shape.enum ? <Segmented value={String(value)} options={shape.enum.map((option) => ({ value: option, label: option }))} onChange={set} ariaLabel={aria} />
        : <input type="text" className="field-input setting-text" aria-label={aria} value={String(value ?? "")} onChange={(event) => set(event.target.value)} />}
    </div>
    {member?.help && <p className="setting-help">{member.help}</p>}
  </div>;
}
