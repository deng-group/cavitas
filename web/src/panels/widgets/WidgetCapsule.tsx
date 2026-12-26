import { ChevronRight } from "lucide-react";
import type { CSSProperties, ReactNode, Ref } from "react";
import type { Settings } from "../../settings/schema";
import { ContributedRow, SettingRow } from "../settings/SettingRow";
import { widgetValue } from "./widget-form";
import type { WidgetSetting } from "./widget-settings";

/** A capsule's padding at each end, the space between its parts, and its colour swatch, in CSS pixels. */
const PAD = 14;
const BETWEEN = 6;
const SWATCH = 12;
const CHEVRON = 12;

let measurer: CanvasRenderingContext2D | null | undefined;

/** How wide a setting's capsule is drawn with its value, in CSS pixels, measured in the capsule's own type. */
export function capsuleWidth({ name, definition, form, value }: WidgetSetting, family: string): number {
  measurer ??= document.createElement("canvas").getContext("2d");
  const text = (words: string) => {
    if (!measurer) return words.length * 7;
    measurer.font = `500 12px ${family}`;
    return measurer.measureText(words).width;
  };
  const shown = widgetValue(definition, value);
  const colour = definition.kind === "colour";
  const link = form === "link";
  return Math.ceil(PAD * 2 + text(name) + (shown ? BETWEEN + text(shown) : 0) + (colour ? BETWEEN + SWATCH : 0) + (link ? BETWEEN + CHEVRON : 0));
}

/** A widget's setting as the panel's own row. */
export function WidgetRow({ setting, app }: { setting: WidgetSetting; app?: boolean }) {
  return setting.contributed ? <ContributedRow setting={setting.contributed} app={app} /> : <SettingRow settingKey={setting.key as keyof Settings} app={app} />;
}

/**
 * One setting as a widget: its name and its value on the corner row's glass, as tall as the row's buttons. A switch
 * that is on is filled with the ink, the way a control takes its tint when on; one that opens the panel ends in a
 * chevron.
 */
export function WidgetCapsule({ setting, open, onPress, onContextMenu, buttonRef, style, className = "", children, inert }: {
  setting: WidgetSetting;
  open?: boolean;
  onPress?(button: HTMLButtonElement): void;
  onContextMenu?(event: React.MouseEvent): void;
  buttonRef?: Ref<HTMLButtonElement>;
  style?: CSSProperties;
  className?: string;
  children?: ReactNode;
  /** Drawn as a picture of the widget, not a control: in the gallery and under a drag. */
  inert?: boolean;
}) {
  const { name, definition, form, value } = setting;
  const shown = widgetValue(definition, value);
  const parts = (
    <>
      <span className="widget-name">{name}</span>
      {definition.kind === "colour" && typeof value === "string" && <span className="widget-swatch" style={{ background: value }} aria-hidden />}
      {shown && <span className="widget-value">{shown}</span>}
      {form === "link" && <ChevronRight size={CHEVRON} strokeWidth={2} className="widget-chevron" aria-hidden />}
      {children}
    </>
  );
  if (inert) {
    return <span className={`widget-capsule glass ${className}`} data-active={form === "toggle" ? Boolean(value) : undefined} style={style} aria-hidden>{parts}</span>;
  }
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`widget-capsule glass ${className}`}
      data-setting={setting.key}
      data-form={form}
      aria-label={form === "toggle" ? definition.ariaLabel : `${definition.ariaLabel}${shown ? `: ${shown}` : ""}`}
      aria-pressed={form === "toggle" ? Boolean(value) : undefined}
      aria-haspopup={form === "card" ? "dialog" : undefined}
      aria-expanded={form === "card" ? Boolean(open) : undefined}
      data-active={form === "toggle" ? Boolean(value) : undefined}
      style={style}
      onClick={(event) => onPress?.(event.currentTarget)}
      onContextMenu={onContextMenu}
    >
      {parts}
    </button>
  );
}
