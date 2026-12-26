import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { useScene, type TabKey } from "../state/store";

/**
 * The quiet route from one section of the panel to another.
 *
 * Two settings that belong to different tabs still act on one picture — which
 * cavities are drawn is the Cavities tab, how they are drawn is the Structure
 * tab — and a sentence naming the other tab leaves somebody to go and find it.
 * This opens it: the tab is switched and the section unfolded in one press, so
 * the control named is the control on screen.
 *
 * It is underlined and 11px rather than a button, because it goes somewhere
 * rather than doing something, and a pill here would read as a third setting on
 * a row of two.
 */
export function SectionLink({
  tab,
  fold,
  children,
}: {
  tab: TabKey;
  fold: string;
  children: ReactNode;
}) {
  const setTab = useScene((state) => state.setTab);
  const openFold = useScene((state) => state.openFold);
  return (
    <button
      type="button"
      data-python="navigate"
      onClick={() => {
        openFold(fold);
        setTab(tab);
      }}
      className="text-button inline-flex items-center gap-1 rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:bg-whisper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
    >
      {children}
      <ChevronRight size={12} strokeWidth={2} aria-hidden />
    </button>
  );
}
