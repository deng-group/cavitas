import type { ReactNode } from "react";

import { ArrowLeftFromLine, ArrowRightFromLine, MoveHorizontal } from "lucide-react";

import { cellOrigin } from "../../viewer/origin";

import { Button } from "../../ui/controls";

import type { AxisName, DeclinedDocument, RepeatMode, SceneDocument, Settings } from "../../types";
import { sitesOf } from "../../document/sites";

/** What periodic context is, behind the info glyph on its section. */
export const PERIODIC_CONTEXT_INFO =
  "Off, the lattice box draws every atom once and nothing else. On, it adds atoms past its faces so the picture " +
  "reads as continuous: one layer, the far atom of each bond the box cuts; and for a sequence, every place the " +
  "box puts an atom at any frame, drawn from the first frame to the last, so the atoms in view do not change " +
  "while it plays. Opacity sets how strong the added atoms are.";

/** A fraction as the percentage the bonding controls are read in. */
export const percent = (value: number): string => `${(value * 100).toFixed(1)}%`;

/** The element pair a declined contact joins, as the panel names it. */
export const pairName = (document: SceneDocument, contact: DeclinedDocument): string =>
  `${sitesOf(document).symbol(contact.start)}-${sitesOf(document).symbol(contact.end)}`;

/** A whole number bare, anything else to two places. */
export const coordinate = (value: number): string =>
  Number.isInteger(value) ? String(value) : value.toFixed(2);

/** Where the lattice box starts, as the Repeat fold names it. */
export function boxName(settings: Pick<Settings, "window">): string {
  return `(${cellOrigin(settings).map(coordinate).join(" ")})`;
}

/**
 * A row whose button opens a page, with what that page has set read under its name.
 *
 * The reading sits under the label rather than beside the button because a moved
 * box or a tilted plane is longer than the room left between the two, and a
 * number cut short is worse than a row one line taller.
 */
export function PageEntry({
  label,
  hint,
  reading,
  action,
  onOpen,
}: {
  label: string;
  hint: string;
  reading: string;
  action: ReactNode;
  onOpen(): void;
}) {
  return (
    <div className="touch-row flex min-h-8 items-center justify-between gap-4 py-1">
      <span className="grid min-w-0" aria-description={hint}>
        <span className="truncate text-ink-muted">{label}</span>
        <span className="truncate font-mono text-[11px] tabular-nums text-ink-faint">{reading}</span>
      </span>
      <Button onClick={onOpen} variant="outline">
        {action}
      </Button>
    </div>
  );
}

export const AXES: { key: AxisName; label: string }[] = [
  { key: "a", label: "a" },
  { key: "b", label: "b" },
  { key: "c", label: "c" },
];

/**
 * Which way the extra cells go, drawn rather than signed.
 *
 * The three choices were −, ± and +, which are the signs of the cell indices
 * they add and say nothing about the picture that comes back. An arrow leaving a
 * line is the picture: the line is the cell under study, and the arrow is the
 * side the copies land on.
 */
export const MODES: { value: RepeatMode; label: ReactNode; title: string }[] = [
  {
    value: "negative",
    label: <ArrowLeftFromLine size={11} strokeWidth={2} aria-hidden />,
    title: "Grow towards negative indices",
  },
  {
    value: "both",
    label: <MoveHorizontal size={11} strokeWidth={2} aria-hidden />,
    title: "Grow outwards from the cell under study",
  },
  {
    value: "positive",
    label: <ArrowRightFromLine size={11} strokeWidth={2} aria-hidden />,
    title: "Grow towards positive indices",
  },
];