import { createContext, useContext, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { foldIsOpen, useScene } from "../state/store";
import { InfoButton } from "./controls";

/**
 * How many sections deep this one is, so a nested body can be told apart from
 * the one holding it without being pushed another twenty pixels to the right.
 *
 * Depth is told by material rather than by distance, which is the rule the
 * cavity list already follows: a top-level body is indented, and everything
 * under it hangs off a hairline spine dropped from its parent's chevron. Three
 * levels of plain indent in a 328px panel leaves a slider narrower than its own
 * label, and a column of settings that steps right twice says no more about
 * what owns what than a line does.
 */
const Depth = createContext(0);

/**
 * A section that keeps its contents until they are asked for.
 *
 * Every tab of this panel used to be a single column of every control it owns,
 * which meant scrolling past four settings to reach the fifth and reading four
 * headings to find out that none of them was the one. A section is now one line
 * until it is opened, so a tab arrives as a short list of subjects and the
 * settings are one press underneath whichever is the right one.
 *
 * The header is the same 11px faint title a plain section carries — a fold is
 * not louder than what it replaces, it is only smaller. What sits on the right
 * is a value and never a description: "1.24 A" or "hidden" says which way a
 * closed section is set, while a sentence explaining what the section is for
 * would be a second heading competing with the first.
 *
 * A fold whose subject is a thing rather than a setting says so with `summary`
 * in place of the title: a cavity group is an index entry into the list under
 * it, so its line is body ink at 13px while a settings section keeps the 11px
 * faint title. Nothing else about the two differs — same chevron, same value on
 * the right, same store.
 *
 * A section that is drawn at all or not at all carries that switch in its own
 * header, as `control`. It is the one setting worth reaching without opening
 * the section — whether there is anything to see — and it stays put while the
 * section is folded away, so a scene can be stripped back to the framework
 * without hunting for the switch that does it. It sits outside the header's
 * own button rather than inside it, because a control nested in a button is
 * neither a button nor reachable by the keyboard as one.
 *
 * Which sections are open lives in the store rather than here, because a tab is
 * discarded and rebuilt when it is switched away from, and a section that shut
 * itself every time is a section nobody opens twice.
 */
export function Fold({
  id,
  title,
  summary,
  value,
  control,
  info,
  flush,
  inactive,
  children,
}: {
  id: string;
  title?: ReactNode;
  /** What is behind the info glyph beside the header, for a section its name cannot explain alone. */
  info?: ReactNode;
  /** What the header reads, when a faint 11px title is not what it is. */
  summary?: ReactNode;
  value?: ReactNode;
  control?: ReactNode;
  /** Drop the body's indent, for contents that carry one of their own. */
  flush?: boolean;
  /** Dim the body: `true` when the header's own switch is off, or a sentence saying why nothing in it applies now. */
  inactive?: boolean | string;
  children: ReactNode;
}) {
  const folds = useScene((state) => state.folds);
  const toggle = useScene((state) => state.toggleFold);
  const open = foldIsOpen(folds, id);
  const depth = useContext(Depth);
  const body = flush || depth !== 1 ? "" : "ml-1.5 border-l border-line-soft pl-3.5";

  return (
    <section className={`grid ${depth === 0 ? "pt-1.5" : ""}`}>
      {/* Named `group/fold` so a `control` may hold itself back until the row
          is pointed at or focused, the way a cavity's crosshair does. */}
      <div className="fold-head group/fold flex min-h-9 items-center gap-2.5">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => toggle(id)}
          className={`flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded-sm text-left transition-colors duration-150 hover:text-ink ${summary ? "text-[11px] font-medium text-ink-faint" : depth === 0 ? "text-[13px] font-semibold text-ink" : "text-[12px] font-semibold text-ink-muted"}`}
        >
          <ChevronDown
            size={12}
            strokeWidth={2.25}
            aria-hidden
            className="shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: open ? "none" : "rotate(-90deg)" }}
          />
          {summary ?? <span className="min-w-0 truncate">{title}</span>}
          {/* No colour of its own, so the whole line answers the pointer as one
              thing. A value that stayed put while its title brightened would read
              as two controls sharing a row. */}
          {value !== undefined && (
            <span className="ml-auto shrink-0 pl-2 font-mono text-[11px] font-normal tabular-nums text-ink-muted">{value}</span>
          )}
        </button>
        {info ? <InfoButton text={info} of={typeof title === "string" ? title : id} /> : null}
        {control}
      </div>
      <div id={id} className="reveal" data-open={open}>
        <div>
          <div className={`grid gap-0.5 pt-0.5 pb-2 ${body}`}>
            {typeof inactive === "string" && <p className="fold-reason">{inactive}</p>}
            <div className={`grid gap-0.5 ${inactive ? "fold-inactive" : ""}`}>
              <Depth.Provider value={depth + 1}>{children}</Depth.Provider>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
