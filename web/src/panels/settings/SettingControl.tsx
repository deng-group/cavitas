import { StructuredControl } from "./StructuredControl";
import { useRuntime } from "../../state/runtime";
import { writeSetting } from "../../state/settings-write";
import { useState } from "react";
import { z } from "zod";
import { SettingsSchema, type Settings } from "../../settings/schema";
import { SETTINGS_REGISTRY, type SettingDefinition } from "../../settings/registry";
import { useScene } from "../../state/store";
import { ColorField, Segmented, Slider, Toggle } from "../../ui/controls";
import { NumberField } from "../../ui/NumberField";
import { ROW_FIELD } from "../../ui/controls-rows";
import { splitUnit } from "../../ui/units";

interface Shape { type?: string; enum?: readonly string[]; labels?: readonly string[]; anyOf?: Shape[]; minimum?: number; maximum?: number }
const shapes = z.toJSONSchema(SettingsSchema, { io: "input" }).properties as Record<keyof Settings, Shape>;

/** Search uses exactly the same control primitives as the app rows. */
export function SettingControl({ settingKey }: { settingKey: keyof Settings }) {
  const runtime = useRuntime();
  const value = useScene((state) => state.settings[settingKey]);
  const declared = shapes[settingKey];
  if (value === null || typeof value === "object") return <StructuredControl settingKey={settingKey} />;
  return <ValueControl definition={SETTINGS_REGISTRY[settingKey]} value={value}
    shape={declared.anyOf?.find((entry) => entry.type !== "null") ?? declared}
    nullable={declared.anyOf?.some((entry) => entry.type === "null")}
    onChange={(next) => {
      const result = SettingsSchema.shape[settingKey].safeParse(next);
      if (result.success) writeSetting(runtime, settingKey, result.data);
      return result.success;
    }} />;
}

/** One value's control, by its kind and shape; `onChange` answers whether the value was taken. */
export function ValueControl({ definition, shape, nullable = false, value, onChange }: {
  definition: SettingDefinition;
  shape: Shape;
  nullable?: boolean;
  value: unknown;
  onChange(value: unknown): boolean;
}) {
  const [text, setText] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [editing, setEditing] = useState(false);
  if (definition.kind === "toggle" && typeof value === "boolean") return <Toggle checked={value} onChange={onChange} ariaLabel={definition.ariaLabel} />;
  if (shape.enum && !nullable) return <Segmented value={String(value)} options={shape.enum.map((v, at) => ({ value: v, label: shape.labels?.[at] ?? v }))} onChange={onChange} ariaLabel={definition.ariaLabel} />;
  if (typeof value === "number") {
    const min = definition.min ?? shape.minimum ?? 0;
    const max = definition.max ?? shape.maximum ?? Math.max(1, value * 2);
    return <>
      <Slider value={value} onChange={onChange} min={min} max={max} step={definition.step ?? 0.01} ariaLabel={definition.label} className="w-24" />
      <NumberField value={value} onChange={onChange} min={definition.min ?? shape.minimum} max={definition.max ?? shape.maximum}
        decimals={definition.decimals ?? 2} suffix={splitUnit(definition.label).unit} ariaLabel={`${definition.label}, as a number`}
        className={`${splitUnit(definition.label).unit ? "w-[5.25rem]" : "w-[4.25rem]"} ${ROW_FIELD}`} />
    </>;
  }
  if (definition.kind === "colour" && typeof value === "string") return <ColorField value={value} onChange={onChange} ariaLabel={definition.ariaLabel} />;
  const structured = typeof value !== "string" || nullable;
  const canonical = structured ? JSON.stringify(value) : String(value);
  return <label className="field setting-wide block"><input type="text" className="field-input setting-text" aria-label={definition.ariaLabel} aria-invalid={invalid}
    value={editing ? text ?? canonical : canonical} spellCheck={false}
    onFocus={() => { setText(canonical); setEditing(true); }}
    onBlur={() => { setEditing(false); setInvalid(false); }}
    onChange={(event) => {
      const input = event.target.value; setText(input);
      try { setInvalid(!onChange(structured ? JSON.parse(input) : input)); } catch { setInvalid(true); }
    }} /></label>;
}
