import { SETTINGS_REGISTRY, type SettingDefinition } from "../settings/registry";
import type { Settings } from "../settings/schema";
import { SettingRow } from "../panels/settings/SettingRow";

import { type ReactNode } from "react";

import { NumberField } from "./NumberField";
import { splitUnit } from "./units";

import { InfoButton, Slider } from "./controls";

/** A labelled row: name on the left, control on the right, nothing between. */
export function Row({
  settingKey,
  settingPart,
  relatedKeys,
  label,
  hint,
  info,
  tone = "plain",
  children,
}: {
  label?: string;
  settingKey?: keyof Settings;
  settingPart?: string;
  relatedKeys?: (keyof Settings)[];
  hint?: string;
  /** What is behind the info glyph, for a label that cannot say it alone. */
  info?: ReactNode;
  /**
   * `quiet` drops the label to the 11px faint note the panel titles sections
   * with. It is for a setting that belongs to the line above it rather than to
   * the tab — a cavity group's opacity under the group's own name — where a
   * full-weight row would read as a peer of the rows it is describing.
   */
  tone?: "plain" | "quiet";
  children: ReactNode;
}) {
  if (settingKey) return <SettingRow info={info} relatedKeys={relatedKeys} settingKey={settingKey} settingPart={settingPart} label={label} hint={hint}>{children}</SettingRow>;
  if (tone === "quiet") {
    return (
      <div className="touch-row flex min-h-7 items-center justify-between gap-4">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[12px] text-ink-muted" aria-description={hint}>{label}</span>
          {info ? <InfoButton text={info} of={label ?? "setting"} /> : null}
        </span>
        <div className="flex shrink-0 items-center gap-2.5">{children}</div>
      </div>
    );
  }
  return (
    <div className="setting-row">
      <div className="setting-label">
        <span className="inline-flex items-center gap-1">
          <span>{label}</span>
          {info ? <InfoButton text={info} of={label ?? "setting"} /> : null}
        </span>
      </div>
      <div className="setting-control">{children}</div>
      {hint ? <p className="setting-help">{hint}</p> : null}
    </div>
  );
}

/**
 * A block of controls, separated from the next by air rather than by a rule.
 *
 * The panel is a piece of glass with one subject on it at a time, so a stack of
 * hairlines would draw more attention than the settings between them. It has no
 * heading for the same reason: every control here already says what it is, and
 * a label over a group of them only repeats the tab it is sitting on.
 */
export function Section({ children }: { children: ReactNode }) {
  return <section className="grid gap-1 py-2">{children}</section>;
}

/** A quiet aside under a control. Used sparingly; most settings say enough. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="pt-1 pb-1 text-[12px] leading-[1.45] text-ink-muted">{children}</p>;
}

/** The number field a row carries at its right edge, beside a slider or alone. */
export const ROW_FIELD = "py-1 text-right text-[12px]";

/**
 * A slider with the number it is setting beside it, typed into or stepped.
 *
 * The number used to be a read-out, which made every value in the panel a thing
 * to be dragged at: a border of exactly 0.08 A, or an opacity matched across two
 * scenes, was a fight with a 96-pixel track. It is a field now, so the slider is
 * for finding a value and the field is for saying one.
 */
export function SliderRow({
  settingKey,
  settingPart,
  label,
  hint,
  info,
  tone,
  unit,
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  steps,
  decimals = 2,
}: {
  label?: string;
  settingKey?: keyof Settings;
  settingPart?: string;
  hint?: string;
  /** What is behind the info glyph beside the label; see `Row`. */
  info?: ReactNode;
  tone?: "plain" | "quiet";
  /**
   * The unit the number is in, set inside the field after it rather than in the
   * label. A row whose value is a length and a row whose value is a fraction
   * read the same until one of them says so, and the place to say it is beside
   * the digits, where the value is read.
   */
  unit?: string;
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
  /**
   * The values this row is allowed to take, when it is a ladder rather than a
   * range. A tolerance runs over decades and its rungs are not evenly spaced, so
   * the slider walks the rungs and the field snaps whatever is typed to the
   * nearest one — by ratio, since the ladder is geometric. The row looks the
   * same either way: the number beside the track is still the value in its unit,
   * never the rung's place in the ladder, because the place is an implementation
   * of the control and the tolerance is what the reader chose.
   */
  steps?: readonly number[];
  decimals?: number;
}) {
  label = label ?? (settingKey ? ((settingPart ? (SETTINGS_REGISTRY[settingKey] as SettingDefinition).members?.[settingPart]?.label : undefined) ?? SETTINGS_REGISTRY[settingKey].label) : "Value");
  const named = splitUnit(label);
  unit = unit ?? named.unit;
  const ladder = steps && steps.length > 1 ? steps : undefined;
  const snap = (next: number) => onChange(ladder ? ladder[nearestStep(ladder, next)] : next);
  return (
    <Row settingKey={settingKey} settingPart={settingPart} label={label} hint={hint} info={info} tone={tone}>
      <Slider
        value={ladder ? nearestStep(ladder, value) : value}
        onChange={(next) => onChange(ladder ? ladder[Math.round(next)] : next)}
        min={ladder ? 0 : min}
        max={ladder ? ladder.length - 1 : max}
        step={ladder ? 1 : step}
        ariaLabel={label}
        className="w-24"
      />
      <NumberField
        value={value}
        onChange={snap}
        min={ladder ? ladder[0] : min}
        max={ladder ? ladder[ladder.length - 1] : max}
        decimals={decimals}
        suffix={unit}
        ariaLabel={unit && !named.unit ? `${label}, as a number in ${unit}` : `${label}, as a number`}
        className={`${unit ? "w-[5.25rem]" : "w-[4.25rem]"} ${ROW_FIELD}`}
      />
    </Row>
  );
}

/** Which rung of a geometric ladder a value is nearest, by ratio. */
function nearestStep(steps: readonly number[], value: number): number {
  const distance = (step: number) =>
    step > 0 && value > 0 ? Math.abs(Math.log(step / value)) : Math.abs(step - value);
  let place = 0;
  for (let index = 1; index < steps.length; index += 1) {
    if (distance(steps[index]) < distance(steps[place])) place = index;
  }
  return place;
}