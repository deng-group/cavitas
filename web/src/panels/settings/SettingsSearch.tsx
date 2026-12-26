import { Search, X } from "lucide-react";
import { useEffect, useRef, type RefObject } from "react";
import { matchingSettings } from "../../settings/registry";
import { IconButton } from "../../ui/controls";
import { matchingContributed, useContributed } from "../../feature/settings";
import { ContributedRow, SettingRow } from "./SettingRow";

/**
 * The settings search, folded into the panel's header as one glyph.
 *
 * Pressed, the field grows out of the glyph to the header's whole width while
 * every other button in the line fades, so the search is the line until it is
 * left (user, 2026-11-06: "put the search as an icon on top, to the left of
 * close right panel, and when clicked the search input field expands and
 * covers whole width (fade hide other icons meanwhile)"). The field stands
 * where the glyph stood when shut, with its own glyph on the button's centre,
 * so the opening reads as the button widening rather than a box arriving.
 *
 * It is left three ways, each the way a search field is left elsewhere:
 * Escape clears it and shuts it, its × does the same, and leaving it with
 * nothing typed shuts it. Leaving it with words in it keeps it open with its
 * results, so a row can be edited with the query still standing. A shut that
 * was asked for (Escape, ×) hands focus back to the glyph; one that happened
 * because focus went elsewhere leaves focus where it went.
 */
export function SettingsSearchGlyph({ open, onOpen, glyphRef, controls }: {
  open: boolean;
  onOpen(): void;
  glyphRef: RefObject<HTMLButtonElement | null>;
  controls: string;
}) {
  return (
    <IconButton title="Search all settings" onClick={onOpen} size={36} buttonRef={glyphRef} expanded={open} controls={controls}
      className="panel-search-open">
      <Search size={16} strokeWidth={1.75} aria-hidden />
    </IconButton>
  );
}

/** The field the glyph opens, laid over the header's whole line. */
export function SettingsSearch({
  id,
  query,
  onQuery,
  open,
  onShut,
  glyphRef,
}: {
  id: string;
  query: string;
  onQuery(query: string): void;
  open: boolean;
  onShut(): void;
  glyphRef: RefObject<HTMLButtonElement | null>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);
  const shut = (giveBack: boolean) => {
    onQuery("");
    onShut();
    // After the line is no longer inert, or the glyph refuses the focus.
    if (giveBack) requestAnimationFrame(() => glyphRef.current?.focus({ preventScroll: true }));
  };
  return (
    <div id={id} ref={field} className="panel-search" data-python="search" data-open={open ? "" : undefined} inert={!open}
      onBlur={(event) => {
        if (field.current?.contains(event.relatedTarget as Node | null)) return;
        if (!query.trim()) shut(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        shut(true);
      }}>
      <span className="panel-search-glyph" aria-hidden><Search size={16} strokeWidth={1.75} /></span>
      <input ref={input} type="search" aria-label="Search all settings" placeholder="Search all settings" value={query}
       
        onChange={(event) => onQuery(event.target.value)} />
      <button type="button" className="icon-btn panel-search-quit" aria-label="Close settings search"
        onClick={() => shut(true)}>
        <X size={14} strokeWidth={1.75} aria-hidden />
      </button>
    </div>
  );
}
export function SettingsMatches({ query }: { query: string }) {
  const matches = matchingSettings(query);
  const contributed = matchingContributed(useContributed((state) => state.settings), query);
  const count = matches.length + contributed.length;
  return <div aria-label="Matching settings" className="settings-matches">
    <p role="status" className="text-[11px] text-ink-faint">{count ? `${count} settings` : "No settings match. Try an app, label or keyword."}</p>
    {matches.map((entry) => <SettingRow key={entry.key} settingKey={entry.key} app />)}
    {contributed.map((setting) => <ContributedRow key={setting.key} setting={setting} app />)}
  </div>;
}
