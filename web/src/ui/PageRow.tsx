import type { ReactNode } from "react";

/**
 * A row that is the way into a page of its own.
 *
 * A cavity used to open in place, under its row, and a guest's pose — six
 * numbers, their tracks and a gizmo — does not fit in a fold of a 320px list
 * without every track being a third of the panel wide. So a cavity row is now a
 * press: the panel becomes that cavity's page and comes back to the list from
 * it. It carries no chevron, because nothing under it opens or closes any
 * more; the whole row lights under the pointer, as a button does. A member of
 * a symmetry group keeps a blank where the fold's 12px mark stood, so its tag
 * still lands on the rail the group header puts its own on.
 */
export function PageRow({
  onOpen,
  summary,
  aside,
  nested = false,
  label,
}: {
  onOpen(): void;
  summary: ReactNode;
  aside?: ReactNode;
  /** Align a member's summary mark with the parent group's summary mark. */
  nested?: boolean;
  /** What the press does, for a screen reader. */
  label: string;
}) {
  return (
    <div data-page-row={nested ? "nested" : "top"} className="rounded-sm">
      <div className={`group/row flex items-center gap-1 pr-1.5 ${nested ? "pl-0" : "pl-1"}`}>
        <button
          type="button"
          aria-label={label}
          data-python="navigate"
          onClick={onOpen}
          className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-lg pr-1 text-left transition-colors duration-150 hover:bg-whisper ${
            nested ? "-ml-0.5 py-1 pl-0" : "py-2 pl-1.5"
          }`}
        >
          {nested && <span aria-hidden className="w-3 shrink-0" />}
          {summary}
        </button>
        {aside}
      </div>
    </div>
  );
}
