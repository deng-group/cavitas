

import { type ReactNode, useRef, useState } from "react";
import { Check as Tick } from "lucide-react";
import { ColorPicker } from "./ColorPicker";

/**
 * A check mark with its word beside it: the switch's answer in less room, for a header that carries two settings
 * (user, 2026-11-07: "if a switch is too big of a space then use another, like check mark").
 */
export function Check({
  checked,
  onChange,
  label,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean;
  onChange(value: boolean): void;
  label: string;
  ariaLabel: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="inline-flex shrink-0 items-center gap-1 rounded-md px-1 py-0.5 text-[11px] text-ink-muted transition-colors hover:text-ink-strong disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span
        aria-hidden
        className={`grid h-3.5 w-3.5 place-items-center rounded-[4px] border transition-colors duration-150 ${
          checked ? "border-ink-strong bg-ink-strong text-raised" : "border-line bg-raised"
        }`}
      >
        {checked && <Tick size={10} strokeWidth={3} />}
      </span>
      {label}
    </button>
  );
}

export function Toggle({
  checked,
  onChange,
  ariaLabel,
  disabled = false,
}: {
  checked: boolean;
  onChange(value: boolean): void;
  ariaLabel: string;
  /** Greyed and deaf to presses: the setting cannot apply to what is on screen. */
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`toggle relative h-[18px] w-8 shrink-0 rounded-full transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-40 ${
        checked ? "bg-ink-strong" : "bg-line"
      }`}
    >
      <span
        className="absolute top-0.5 left-0.5 h-3.5 w-3.5 rounded-full bg-raised shadow-[var(--control-shadow)] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] will-change-transform"
        style={{ transform: checked ? "translateX(14px)" : "none" }}
      />
    </button>
  );
}

export function Slider({
  value,
  onChange,
  min = 0,
  max = 1,
  step = 0.01,
  ariaLabel,
  className = "w-24",
}: {
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
  ariaLabel: string;
  className?: string;
}) {
  const filled = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      value={value}
      min={min}
      max={max}
      step={step}
      aria-label={ariaLabel}
      // No key moves the track. A slider is swept with a pointer and set
      // exactly in the field beside it, and a track that had been clicked on
      // answered the arrow somebody pressed to walk the list by redrawing the
      // scene instead. Nothing in the panel changes a value on an arrow.
      onKeyDown={(event) => {
        if (event.key.startsWith("Arrow") || event.key === "Home" || event.key === "End") {
          event.preventDefault();
        }
      }}
      onChange={(event) => onChange(Number(event.target.value))}
      className={`h-1 cursor-pointer appearance-none rounded-full accent-ink-strong ${className}`}
      style={{
        background: `linear-gradient(to right, var(--color-ink-strong) ${filled}%, var(--color-line) ${filled}%)`,
      }}
    />
  );
}

/** A pill of mutually exclusive choices, filled where the choice landed. */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  wide,
}: {
  value: T;
  options: { value: T; label: ReactNode; title?: string }[];
  onChange(value: T): void;
  ariaLabel: string;
  /** Fill the row and set the type at reading size, for a control that is the
   * subject of its block rather than the answer to a label beside it. */
  wide?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={`segmented flex items-center gap-0.5 rounded-full bg-whisper p-0.5 ${
        wide ? "w-full" : ""
      }`}
    >
      {options.map((option) => {
        const tip = option.title ?? (typeof option.label === "string" ? option.label : undefined);
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-label={tip}
            aria-checked={value === option.value}
            onClick={() => onChange(option.value)}
            // Never wrapped. A label that runs onto a second line makes its own
            // pill taller than the rest and the whole row ragged, which reads as
            // a broken control rather than a long word.
            className={`grid place-items-center whitespace-nowrap rounded-full leading-none transition-colors duration-150 ${
              wide ? "flex-1 px-3 py-1.5 text-xs" : "min-w-7 px-2 py-[3px] text-[11px]"
            } ${
              value === option.value
                ? "bg-raised text-ink shadow-[var(--control-shadow)]"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * A colour, as a sample of the thing it colours.
 *
 * It is the one control in the panel that is not a pill: it is the `Tag`'s
 * square, at the `Tag`'s size and corner, because colour in this panel means a
 * cavity and a cavity wears a square. A round swatch beside a column of square
 * tags was the only circle on the tab, and it read as a different kind of thing
 * rather than as the colour of the tags under it.
 */
export function ColorField({
  value,
  onChange,
  ariaLabel,
  swatch,
}: {
  value: string;
  onChange(value: string): void;
  ariaLabel: string;
  /**
   * What the square shows, when that is not the value being edited.
   *
   * The two part company under the palette filter: the scene draws a muted
   * colour and the picker still has to open on, and write back, the colour that
   * was chosen. Showing the muted one keeps the square agreeing with the tag
   * beside it and with the marker both of them stand for; keeping the input on
   * the chosen one is what stops a drag on the Colour slider from quietly
   * baking the filter into the cavity's own colour.
   */
  swatch?: string;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((was) => !was)}
        className={`color-field relative block h-[22px] w-[22px] shrink-0 cursor-pointer rounded-[7px] ring-1 transition-[transform,box-shadow] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] hover:scale-110 ${
          open ? "scale-110 ring-ink-strong" : "ring-line"
        }`}
      >
        <span className="absolute inset-0 rounded-[inherit]" style={{ background: swatch ?? value }} />
      </button>
      {open && button.current && (
        <ColorPicker
          value={value}
          onChange={onChange}
          ariaLabel={ariaLabel}
          anchor={button.current}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function TextField({
  value,
  onChange,
  ariaLabel,
  placeholder,
  className = "",
}: {
  value: string;
  onChange(value: string): void;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <label className="field block">
      <input
        type="text"
        value={value}
        spellCheck={false}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={`field-input ${className}`}
      />
    </label>
  );
}