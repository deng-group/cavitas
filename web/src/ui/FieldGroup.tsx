import type { ReactNode } from "react";

/** Fields sit three to a row, so a triplet is one row and a lone number is a column of it. */
export const FIELDS = "grid grid-cols-3 gap-1.5";

/** Tracks sit in the same three columns, so each one is under the field it moves. */
export const TRACKS = "mt-1.5 grid grid-cols-3 gap-1.5 px-1";

/**
 * A quantity the panel lets you type: its name, its unit, and the boxes under them.
 *
 * Every typed quantity in the viewer is written this way, whether it has three
 * numbers or one. The legend carries the name at 11px faint with the unit in
 * mono beside it, and the boxes below it keep the same three columns however
 * many of them there are — a camera's zoom lines up under its angle's x, and
 * nothing in the block has to be read twice to find out what it sets.
 *
 * The unit lives here rather than inside the field: a legend says it once for
 * the whole group, and a suffix repeated in every box spends the width the
 * numbers need.
 */
export function FieldGroup({
  legend,
  unit,
  hint,
  children,
}: {
  legend: string;
  unit: string;
  /** What the quantity means, read to a screen reader (never a hover tooltip). Most groups need nothing. */
  hint?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="min-w-0 border-0 p-0">
      <legend className="mb-1.5 text-[13px] text-ink" aria-description={hint}>
        {legend} <span className="font-mono text-[11px] text-ink-muted">{unit}</span>
      </legend>
      {children}
    </fieldset>
  );
}
