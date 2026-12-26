import { useEffect, useState } from "react";
import { clamp, round } from "../lib/math";

interface Props {
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
}

/**
 * A number you type into.
 *
 * The field commits every keystroke that parses, so the scene follows what is
 * being typed rather than waiting for a blur. Its text is held locally while it
 * has focus, because a half-typed `-` or `1.` is not a number and reformatting
 * it under the cursor would make the field impossible to type in; on blur it
 * takes the canonical text back.
 *
 * **No arrow key changes the value.** All four used to step it, which meant a
 * field that had been clicked in — and a field is clicked in to read it as
 * often as to set it — quietly redrew the scene on the keystroke somebody
 * pressed to walk the list or move the caret. A number is typed here; the
 * slider beside it is what a value is swept with.
 *
 * A `prefix` or `suffix` is a quiet mark inside the field rather than a caption
 * over it: three fields in a row need to say which axis each one is, and a
 * letter at the left of the box says it where the number is read.
 */
export function NumberField({
  value,
  onChange,
  min = -Infinity,
  max = Infinity,
  decimals = 3,
  prefix,
  suffix,
  label,
  ariaLabel,
  className = "",
}: Props) {
  const [text, setText] = useState(() => format(value, decimals));
  const [editing, setEditing] = useState(false);
  const invalid = editing && !Number.isFinite(Number(text));

  useEffect(() => {
    if (!editing) setText(format(value, decimals));
  }, [value, decimals, editing]);

  const Box = label ? "div" : "label";
  const field = (
    <Box className="field relative block min-w-0">
      <input
        type="text"
        inputMode="decimal"
        value={text}
        aria-label={ariaLabel ?? label}
        aria-invalid={invalid}
        spellCheck={false}
        className={`field-input ${className}`}
        style={{ paddingLeft: prefix ? "1.25rem" : undefined, paddingRight: suffix ? "1.625rem" : prefix ? "1.25rem" : undefined }}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          setEditing(false);
          setText(format(value, decimals));
        }}
        onChange={(event) => {
          setText(event.target.value);
          const parsed = Number(event.target.value);
          if (event.target.value.trim() !== "" && Number.isFinite(parsed)) {
            onChange(round(clamp(parsed, min, max), decimals));
          }
        }}
      />
      {prefix && (
        <span className="pointer-events-none absolute inset-y-0 left-2 grid place-items-center font-mono text-[11px] text-ink-muted">
          {prefix}
        </span>
      )}
      {suffix && (
        <span className="pointer-events-none absolute inset-y-0 right-2.5 grid place-items-center font-mono text-[11px] text-ink-muted">
          {suffix}
        </span>
      )}
    </Box>
  );

  if (!label) return field;
  return (
    <label className="grid min-w-0 gap-1">
      <span className="text-[10px] font-medium uppercase tracking-[0.06em] text-ink-faint">
        {label}
      </span>
      {field}
    </label>
  );
}

function format(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return "";
  return String(round(value, decimals));
}
