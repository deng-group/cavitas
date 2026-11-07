import { ChevronRight } from "lucide-react";
import type { ComponentType } from "react";
import type { TabKey } from "../../state/store";

/** One page under Settings: its key, its name, what it is about in a line, and its glyph. */
export interface SettingsPage {
  key: TabKey;
  title: string;
  about: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
}

/**
 * The settings that are about this device and this panel rather than the picture, each a page of its own, as a cavity
 * is a page of its own under the Cavities list (user, 2026-11-07: "move cache, interaction, and cloud into something
 * called setting ... u can have secondary page like how cavities do it"). Each page goes back here from its header.
 */
export function SettingsTab({ pages, onOpen }: { pages: readonly SettingsPage[]; onOpen(tab: TabKey): void }) {
  return (
    <nav aria-label="Settings pages" className="grid gap-1 pt-1">
      {pages.map((page) => (
        <button
          key={page.key}
          type="button"
          onClick={() => onOpen(page.key)}
          className="settings-page group flex min-w-0 items-center gap-3 rounded-xl px-2 py-2 text-left transition-colors duration-150 hover:bg-whisper focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <span className="home-icon shrink-0" aria-hidden>
            <page.icon size={18} strokeWidth={1.75} />
          </span>
          <span className="grid min-w-0 flex-1">
            <span className="settings-page-title truncate text-[13px] font-medium text-ink">{page.title}</span>
            <span className="truncate text-[11px] text-ink-faint">{page.about}</span>
          </span>
          <ChevronRight size={14} strokeWidth={1.75} aria-hidden className="shrink-0 text-ink-faint group-hover:text-ink" />
        </button>
      ))}
    </nav>
  );
}
